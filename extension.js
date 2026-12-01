/* SPDX-License-Identifier: GPL-2.0-or-later */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';
import { QuickMenuToggle, SystemIndicator } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import {
    MODES,
    computeScale,
    formatOsdLabel,
    getMode,
    getNextCycleMode,
} from './modes.js';

const ANIMATION_MS = 160;
const HOVER_POLL_MS = 100;
const BOTTOM_ENTER_PX = 72;
const BOTTOM_EXIT_PX = 160;
const REZOOM_DELAY_MS = 500;

export default class FullscreenAspectFillExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._windows = new Map();
        this._unredirectInhibited = false;
        this._overviewHidden = false;
        this._lastFullscreenWindow = null;
        this._hoverPollId = null;

        this._setupQuickSettings();
        this._registerKeybindings();

        this._windowCreatedId = global.display.connect('window-created', (_display, win) => {
            this._watchWindow(win);
        });
        this._focusChangedId = global.display.connect('notify::focus-window', () => {
            const focused = global.display.focus_window;
            if (focused?.is_fullscreen())
                this._lastFullscreenWindow = focused;
            this._syncQuickSettings();
        });
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            for (const win of this._windows.keys())
                this._syncWindowScale(win, false);
        });
        this._overviewShowingId = Main.overview.connect('showing', () => {
            this._overviewHidden = true;
            this._stopHoverPolling();
            for (const win of this._windows.keys())
                this._syncWindowScale(win, false);
        });
        this._overviewHiddenId = Main.overview.connect('hidden', () => {
            this._overviewHidden = false;
            for (const win of this._windows.keys())
                this._syncWindowScale(win, false);
            this._syncHoverPolling();
        });

        this._settingsIds = [
            this._settings.connect('changed::custom-zoom', () => {
                this._syncSliderFromSettings();
                for (const [win, entry] of this._windows) {
                    if (entry.mode === 'custom')
                        this._syncWindowScale(win, false);
                }
            }),
            this._settings.connect('changed::default-mode', () => {
                this._syncQuickSettings();
            }),
            this._settings.connect('changed::reveal-on-bottom-hover', () => {
                this._syncHoverToggleFromSettings();
                this._syncHoverPolling();
            }),
        ];

        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (win)
                this._watchWindow(win);
        }

        this._syncQuickSettings();
    }

    disable() {
        Main.wm.removeKeybinding('toggle-shortcut');
        Main.wm.removeKeybinding('reset-shortcut');

        if (this._windowCreatedId) {
            global.display.disconnect(this._windowCreatedId);
            this._windowCreatedId = null;
        }
        if (this._focusChangedId) {
            global.display.disconnect(this._focusChangedId);
            this._focusChangedId = null;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = null;
        }
        if (this._overviewShowingId) {
            Main.overview.disconnect(this._overviewShowingId);
            this._overviewShowingId = null;
        }
        if (this._overviewHiddenId) {
            Main.overview.disconnect(this._overviewHiddenId);
            this._overviewHiddenId = null;
        }

        if (this._settingsIds) {
            for (const id of this._settingsIds)
                this._settings.disconnect(id);
            this._settingsIds = null;
        }

        this._stopHoverPolling();

        for (const win of Array.from(this._windows.keys()))
            this._unwatchWindow(win);
        this._windows.clear();

        this._setUnredirectInhibited(false);
        this._destroyQuickSettings();

        this._lastFullscreenWindow = null;
        this._settings = null;
    }

    _registerKeybindings() {
        Main.wm.addKeybinding(
            'toggle-shortcut',
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL,
            () => this._cycleActiveFullscreenWindow()
        );
        Main.wm.addKeybinding(
            'reset-shortcut',
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL,
            () => this._resetActiveFullscreenWindow()
        );
    }

    _setupQuickSettings() {
        this._indicator = new SystemIndicator();
        this._toggle = new QuickMenuToggle({
            title: 'Aspect Fill',
            iconName: 'view-fullscreen-symbolic',
            toggleMode: true,
        });
        this._toggle.menu.setHeader('view-fullscreen-symbolic', 'Fullscreen Aspect Fill', 'Fill 16:10 screen without black bars');

        this._toggleClickedId = this._toggle.connect('clicked', () => {
            const win = this._findTargetFullscreenWindow();
            if (win) {
                const entry = this._windows.get(win);
                const nextMode = entry && entry.mode !== 'off' ? 'off' : 'crop-16-9';
                this._setWindowMode(win, nextMode, true);
            } else {
                const cur = this._settings.get_string('default-mode');
                const next = cur === 'off' ? 'crop-16-9' : 'off';
                this._settings.set_string('default-mode', next);
                this._syncQuickSettings();
            }
        });

        this._modeItems = new Map();
        for (const mode of MODES) {
            const item = new PopupMenu.PopupMenuItem(mode.label);
            item.connect('activate', () => {
                const win = this._findTargetFullscreenWindow();
                if (win) {
                    this._setWindowMode(win, mode.id, true);
                } else {
                    this._settings.set_string('default-mode', mode.id);
                    this._syncQuickSettings();
                }
            });
            this._toggle.menu.addMenuItem(item);
            this._modeItems.set(mode.id, item);
        }

        this._toggle.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const zoomItem = new PopupMenu.PopupBaseMenuItem({ activate: false });
        const zoomIcon = new St.Icon({
            icon_name: 'zoom-in-symbolic',
            style_class: 'popup-menu-icon',
        });
        this._zoomSlider = new Slider((this._settings.get_int('custom-zoom') - 100) / 100);
        this._zoomSlider.accessible_name = 'Custom zoom percentage';
        this._zoomSlider.x_expand = true;
        this._zoomLabel = new St.Label({
            text: `${this._settings.get_int('custom-zoom')}%`,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._zoomSliderId = this._zoomSlider.connect('notify::value', () => {
            const pct = Math.round(100 + this._zoomSlider.value * 100);
            this._zoomLabel.text = `${pct}%`;
            if (this._settings.get_int('custom-zoom') !== pct)
                this._settings.set_int('custom-zoom', pct);
        });
        zoomItem.add_child(zoomIcon);
        zoomItem.add_child(this._zoomSlider);
        zoomItem.add_child(this._zoomLabel);
        this._toggle.menu.addMenuItem(zoomItem);

        this._toggle.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._hoverRevealItem = new PopupMenu.PopupSwitchMenuItem(
            'Reveal Bottom Controls',
            this._settings.get_boolean('reveal-on-bottom-hover')
        );
        this._hoverRevealId = this._hoverRevealItem.connect('toggled', (_item, state) => {
            if (this._settings.get_boolean('reveal-on-bottom-hover') !== state)
                this._settings.set_boolean('reveal-on-bottom-hover', state);
        });
        this._toggle.menu.addMenuItem(this._hoverRevealItem);
        this._toggle.menu.addAction('Preferences', () => this.openPreferences());

        this._indicator.quickSettingsItems.push(this._toggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    _destroyQuickSettings() {
        if (this._toggleClickedId && this._toggle) {
            this._toggle.disconnect(this._toggleClickedId);
            this._toggleClickedId = null;
        }
        if (this._zoomSliderId && this._zoomSlider) {
            this._zoomSlider.disconnect(this._zoomSliderId);
            this._zoomSliderId = null;
        }
        if (this._hoverRevealId && this._hoverRevealItem) {
            this._hoverRevealItem.disconnect(this._hoverRevealId);
            this._hoverRevealId = null;
        }
        this._modeItems?.clear();
        this._modeItems = null;
        this._hoverRevealItem = null;
        this._zoomSlider = null;
        this._zoomLabel = null;
        this._toggle?.destroy();
        this._toggle = null;
        this._indicator?.destroy();
        this._indicator = null;
    }

    _syncSliderFromSettings() {
        if (!this._zoomSlider || !this._settings)
            return;
        const pct = this._settings.get_int('custom-zoom');
        const normalized = (pct - 100) / 100;
        if (Math.abs(this._zoomSlider.value - normalized) > 0.005)
            this._zoomSlider.value = normalized;
        if (this._zoomLabel)
            this._zoomLabel.text = `${pct}%`;
    }

    _syncHoverToggleFromSettings() {
        if (!this._hoverRevealItem || !this._settings)
            return;
        const enabled = this._settings.get_boolean('reveal-on-bottom-hover');
        if (this._hoverRevealItem.state !== enabled)
            this._hoverRevealItem.setToggleState(enabled);
    }

    _syncQuickSettings() {
        if (!this._toggle || !this._settings)
            return;

        const win = this._findTargetFullscreenWindow();
        const activeMode = win
            ? (this._windows.get(win)?.mode ?? 'off')
            : this._settings.get_string('default-mode');

        this._toggle.checked = activeMode !== 'off';
        const modeObj = getMode(activeMode);
        this._toggle.subtitle = win
            ? modeObj.shortLabel
            : `Auto: ${modeObj.shortLabel}`;

        for (const [id, item] of this._modeItems) {
            item.setOrnament(
                id === activeMode ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE
            );
        }
    }

    _watchWindow(win) {
        if (this._windows.has(win))
            return;

        const initialMode = win.is_fullscreen()
            ? this._settings.get_string('default-mode')
            : 'off';

        const entry = {
            mode: initialMode,
            applied: false,
            peeking: false,
            rezoomTimerId: null,
            savedPivot: null,
            signalIds: [
                win.connect('notify::fullscreen', () => this._onFullscreenChanged(win)),
                win.connect('notify::minimized', () => this._syncWindowScale(win, false)),
                win.connect('size-changed', () => this._syncWindowScale(win, false)),
                win.connect('unmanaged', () => this._unwatchWindow(win)),
            ],
        };
        this._windows.set(win, entry);

        if (win.is_fullscreen()) {
            this._lastFullscreenWindow = win;
            if (initialMode !== 'off') {
                this._syncWindowScale(win, false);
                this._syncHoverPolling();
            }
        }
    }

    _unwatchWindow(win) {
        const entry = this._windows.get(win);
        if (!entry)
            return;

        this._clearEntryPeekState(entry);
        for (const id of entry.signalIds)
            win.disconnect(id);

        this._resetActorImmediate(win, entry);
        this._windows.delete(win);

        if (this._lastFullscreenWindow === win)
            this._lastFullscreenWindow = null;

        this._updateUnredirectState();
        this._syncHoverPolling();
        this._syncQuickSettings();
    }

    _onFullscreenChanged(win) {
        const entry = this._windows.get(win);
        if (!entry)
            return;

        this._clearEntryPeekState(entry);
        if (win.is_fullscreen()) {
            this._lastFullscreenWindow = win;
            entry.mode = this._settings.get_string('default-mode');
            this._syncWindowScale(win, true);
        } else {
            entry.mode = 'off';
            this._syncWindowScale(win, true);
        }

        this._syncHoverPolling();
        this._syncQuickSettings();
    }

    _findTargetFullscreenWindow() {
        const focused = global.display.focus_window;
        if (focused?.is_fullscreen())
            return focused;

        if (this._lastFullscreenWindow?.is_fullscreen()) {
            const ws = global.workspace_manager.get_active_workspace();
            if (this._lastFullscreenWindow.located_on_workspace?.(ws))
                return this._lastFullscreenWindow;
        }

        const ws = global.workspace_manager.get_active_workspace();
        const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, ws);
        return windows.find(w => w.is_fullscreen() && !w.minimized) ?? null;
    }

    _cycleActiveFullscreenWindow() {
        const win = this._findTargetFullscreenWindow();
        if (!win) {
            this._showOsd(Main.layoutManager.primaryIndex, 'Fullscreen a window first');
            return;
        }

        const entry = this._windows.get(win);
        const currentMode = entry?.mode ?? 'off';
        const nextMode = getNextCycleMode(currentMode);
        this._setWindowMode(win, nextMode, true);
    }

    _resetActiveFullscreenWindow() {
        const win = this._findTargetFullscreenWindow();
        if (!win)
            return;
        this._setWindowMode(win, 'off', true);
    }

    _setWindowMode(win, modeId, showOsd) {
        if (!this._windows.has(win))
            this._watchWindow(win);

        const entry = this._windows.get(win);
        this._clearEntryPeekState(entry);
        entry.mode = modeId;
        const scale = this._syncWindowScale(win, true);
        this._syncHoverPolling();
        this._syncQuickSettings();

        if (showOsd) {
            const monitorIdx = Math.max(0, win.get_monitor());
            this._showOsd(monitorIdx, formatOsdLabel(modeId, scale));
        }
    }

    _syncWindowScale(win, animate) {
        const entry = this._windows.get(win);
        if (!entry)
            return { sx: 1.0, sy: 1.0 };

        const actor = win.get_compositor_private();
        if (!actor)
            return { sx: 1.0, sy: 1.0 };

        if (!win.is_fullscreen() || win.minimized || entry.mode === 'off')
            this._clearEntryPeekState(entry);

        const shouldApply = win.is_fullscreen()
            && !win.minimized
            && !this._overviewHidden
            && entry.mode !== 'off'
            && !entry.peeking;

        if (!shouldApply) {
            this._applyActorScale(actor, entry, 1.0, 1.0, animate, false);
            this._updateUnredirectState();
            return { sx: 1.0, sy: 1.0 };
        }

        const monitorIdx = Math.max(0, win.get_monitor());
        const monitor = global.display.get_monitor_geometry(monitorIdx);
        const customZoom = this._settings.get_int('custom-zoom');
        const scale = computeScale(entry.mode, monitor.width, monitor.height, customZoom);

        const isZoomed = Math.abs(scale.sx - 1.0) >= 0.005 || Math.abs(scale.sy - 1.0) >= 0.005;
        this._applyActorScale(actor, entry, scale.sx, scale.sy, animate, isZoomed);
        this._updateUnredirectState();
        return scale;
    }

    _applyActorScale(actor, entry, sx, sy, animate, isZoomed) {
        if (isZoomed && !entry.savedPivot) {
            const pivot = actor.pivot_point;
            entry.savedPivot = { x: pivot.x, y: pivot.y };
            actor.set_pivot_point(0.5, 0.5);
        }

        entry.applied = isZoomed;
        actor.remove_all_transitions();

        const useAnim = animate && this._settings?.get_boolean('animate');
        if (!useAnim) {
            actor.set_scale(sx, sy);
            if (!isZoomed && entry.savedPivot) {
                actor.set_pivot_point(entry.savedPivot.x, entry.savedPivot.y);
                entry.savedPivot = null;
            }
            return;
        }

        actor.ease({
            scale_x: sx,
            scale_y: sy,
            duration: ANIMATION_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                if (!entry.applied && entry.savedPivot) {
                    actor.set_pivot_point(entry.savedPivot.x, entry.savedPivot.y);
                    entry.savedPivot = null;
                }
            },
        });
    }

    _resetActorImmediate(win, entry) {
        const actor = win.get_compositor_private();
        if (!actor)
            return;

        actor.remove_all_transitions();
        if (entry.applied || entry.savedPivot) {
            actor.set_scale(1.0, 1.0);
            if (entry.savedPivot) {
                actor.set_pivot_point(entry.savedPivot.x, entry.savedPivot.y);
                entry.savedPivot = null;
            }
        }
        entry.applied = false;
    }

    _updateUnredirectState() {
        const shouldInhibit = Array.from(this._windows.values()).some(
            e => e.applied || e.peeking
        );
        this._setUnredirectInhibited(shouldInhibit);
    }

    _clearEntryPeekState(entry) {
        if (entry.rezoomTimerId) {
            GLib.source_remove(entry.rezoomTimerId);
            entry.rezoomTimerId = null;
        }
        entry.peeking = false;
    }

    _syncHoverPolling() {
        const enabled = this._settings?.get_boolean('reveal-on-bottom-hover')
            && !this._overviewHidden;

        if (!enabled) {
            this._stopHoverPolling();
            for (const [win, entry] of this._windows) {
                if (entry.peeking || entry.rezoomTimerId) {
                    this._clearEntryPeekState(entry);
                    this._syncWindowScale(win, true);
                }
            }
            return;
        }

        const hasZoomedFullscreen = Array.from(this._windows.entries()).some(
            ([win, entry]) => win.is_fullscreen() && !win.minimized && entry.mode !== 'off'
        );

        if (!hasZoomedFullscreen) {
            this._stopHoverPolling();
            return;
        }

        if (!this._hoverPollId) {
            this._hoverPollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_POLL_MS, () => {
                return this._pollPointerHover();
            });
        }
    }

    _stopHoverPolling() {
        if (this._hoverPollId) {
            GLib.source_remove(this._hoverPollId);
            this._hoverPollId = null;
        }
        for (const entry of this._windows?.values() ?? [])
            this._clearEntryPeekState(entry);
    }

    _pollPointerHover() {
        if (!this._settings?.get_boolean('reveal-on-bottom-hover') || this._overviewHidden) {
            this._hoverPollId = null;
            return GLib.SOURCE_REMOVE;
        }

        const activeEntries = Array.from(this._windows.entries()).filter(
            ([win, entry]) => win.is_fullscreen() && !win.minimized && entry.mode !== 'off'
        );
        if (activeEntries.length === 0) {
            this._hoverPollId = null;
            return GLib.SOURCE_REMOVE;
        }

        const [px, py] = global.get_pointer();
        for (const [win, entry] of activeEntries) {
            const monitorIdx = Math.max(0, win.get_monitor());
            const monitor = global.display.get_monitor_geometry(monitorIdx);
            const inX = px >= monitor.x && px < monitor.x + monitor.width;
            const distFromBottom = (monitor.y + monitor.height) - py;

            if (!entry.peeking) {
                if (inX && distFromBottom >= 0 && distFromBottom <= BOTTOM_ENTER_PX) {
                    this._clearEntryPeekState(entry);
                    entry.peeking = true;
                    this._syncWindowScale(win, true);
                }
            } else {
                if (inX && distFromBottom >= 0 && distFromBottom <= BOTTOM_EXIT_PX) {
                    if (entry.rezoomTimerId) {
                        GLib.source_remove(entry.rezoomTimerId);
                        entry.rezoomTimerId = null;
                    }
                } else if (!entry.rezoomTimerId) {
                    entry.rezoomTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REZOOM_DELAY_MS, () => {
                        entry.rezoomTimerId = null;
                        if (entry.peeking) {
                            entry.peeking = false;
                            this._syncWindowScale(win, true);
                        }
                        return GLib.SOURCE_REMOVE;
                    });
                }
            }
        }

        return GLib.SOURCE_CONTINUE;
    }

    _setUnredirectInhibited(inhibit) {
        if (inhibit === this._unredirectInhibited)
            return;

        if (global.compositor?.disable_unredirect) {
            if (inhibit)
                global.compositor.disable_unredirect();
            else
                global.compositor.enable_unredirect();
        } else if (Meta.disable_unredirect_for_display) {
            if (inhibit)
                Meta.disable_unredirect_for_display(global.display);
            else
                Meta.enable_unredirect_for_display(global.display);
        }

        this._unredirectInhibited = inhibit;
    }

    _showOsd(monitorIndex, label) {
        if (!this._settings?.get_boolean('show-osd'))
            return;

        const icon = Gio.Icon.new_for_string('view-fullscreen-symbolic');
        const osd = Main.osdWindowManager;
        const showFn = osd.showOne ?? osd.show;
        if (typeof showFn === 'function')
            showFn.call(osd, monitorIndex, icon, label, null);
    }
}
