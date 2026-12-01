/* SPDX-License-Identifier: GPL-2.0-or-later */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { MODES } from './modes.js';

export default class FullscreenAspectFillPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'view-fullscreen-symbolic',
        });

        const behaviorGroup = new Adw.PreferencesGroup({
            title: 'Fullscreen Behavior',
            description: 'Eliminate top and bottom black bars on 16:10 or ultrawide displays.',
        });
        page.add(behaviorGroup);

        const modeIds = MODES.map(m => m.id);
        const modeRow = new Adw.ComboRow({
            title: 'Auto-Apply on Fullscreen',
            subtitle: 'Mode applied automatically when any window enters fullscreen.',
            model: new Gtk.StringList({ strings: MODES.map(m => m.label) }),
        });
        const syncModeRow = () => {
            const idx = modeIds.indexOf(settings.get_string('default-mode'));
            if (idx >= 0 && modeRow.selected !== idx)
                modeRow.selected = idx;
        };
        syncModeRow();
        modeRow.connect('notify::selected', () => {
            const id = modeIds[modeRow.selected] ?? 'off';
            if (settings.get_string('default-mode') !== id)
                settings.set_string('default-mode', id);
        });
        settings.connect('changed::default-mode', syncModeRow);
        behaviorGroup.add(modeRow);

        const zoomRow = new Adw.SpinRow({
            title: 'Custom Zoom (%)',
            subtitle: 'Used when Custom Zoom mode is selected (111% fills 16:9 on 16:10).',
            adjustment: new Gtk.Adjustment({
                lower: 100,
                upper: 200,
                step_increment: 1,
                page_increment: 5,
            }),
        });
        settings.bind('custom-zoom', zoomRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(zoomRow);

        const animateRow = new Adw.SwitchRow({
            title: 'Smooth Transitions',
            subtitle: 'Animate window zoom when switching aspect modes.',
        });
        settings.bind('animate', animateRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(animateRow);

        const osdRow = new Adw.SwitchRow({
            title: 'On-Screen Indicator (OSD)',
            subtitle: 'Briefly show the selected mode when toggling via shortcut.',
        });
        settings.bind('show-osd', osdRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(osdRow);

        const hoverRevealRow = new Adw.SwitchRow({
            title: 'Reveal Controls on Bottom Hover',
            subtitle: 'Temporarily un-zoom when moving the cursor to the bottom edge (for YouTube/player bars).',
        });
        settings.bind('reveal-on-bottom-hover', hoverRevealRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        behaviorGroup.add(hoverRevealRow);

        const shortcutGroup = new Adw.PreferencesGroup({
            title: 'Keyboard Shortcuts',
            description: 'Works in any fullscreen app (browsers, video players, games).',
        });
        page.add(shortcutGroup);

        shortcutGroup.add(this._createShortcutRow(
            window,
            settings,
            'toggle-shortcut',
            'Cycle Aspect Mode',
            'Cycle Normal → Fill 16:9 → Fill 21:9 → Stretch 16:9'
        ));
        shortcutGroup.add(this._createShortcutRow(
            window,
            settings,
            'reset-shortcut',
            'Reset to Normal',
            'Immediately restore 100% scale on the active fullscreen window'
        ));

        window.add(page);
    }

    _createShortcutRow(parentWindow, settings, key, title, subtitle) {
        const row = new Adw.ActionRow({ title, subtitle });

        const label = new Gtk.ShortcutLabel({
            disabled_text: 'Disabled',
            valign: Gtk.Align.CENTER,
        });
        const updateLabel = () => {
            const accels = settings.get_strv(key);
            label.accelerator = accels[0] ?? '';
        };
        updateLabel();
        settings.connect(`changed::${key}`, updateLabel);

        const button = new Gtk.Button({
            label: 'Change',
            valign: Gtk.Align.CENTER,
        });
        button.connect('clicked', () => this._promptShortcut(parentWindow, settings, key, title));

        row.add_suffix(label);
        row.add_suffix(button);
        row.activatable_widget = button;
        return row;
    }

    _promptShortcut(parentWindow, settings, key, title) {
        const dialog = new Gtk.Window({
            title: `Set "${title}"`,
            transient_for: parentWindow,
            modal: true,
            resizable: false,
            default_width: 360,
            default_height: 160,
        });

        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            margin_top: 24,
            margin_bottom: 24,
            margin_start: 24,
            margin_end: 24,
            valign: Gtk.Align.CENTER,
        });
        box.append(new Gtk.Label({
            label: 'Press a new shortcut key combination',
            css_classes: ['title-4'],
        }));
        box.append(new Gtk.Label({
            label: 'Press Escape to cancel, or Backspace to disable.',
            css_classes: ['dim-label'],
        }));
        dialog.set_child(box);

        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_ctrl, keyval, _keycode, state) => {
            const mask = state & Gtk.accelerator_get_default_mod_mask();

            if (keyval === Gdk.KEY_Escape && mask === 0) {
                dialog.close();
                return true;
            }
            if (keyval === Gdk.KEY_BackSpace && mask === 0) {
                settings.set_strv(key, []);
                dialog.close();
                return true;
            }
            if (isModifierKey(keyval))
                return true;

            if (Gtk.accelerator_valid(keyval, mask)) {
                const accel = Gtk.accelerator_name(keyval, mask);
                settings.set_strv(key, [accel]);
                dialog.close();
                return true;
            }
            return false;
        });
        dialog.add_controller(controller);
        dialog.present();
    }
}

function isModifierKey(keyval) {
    return [
        Gdk.KEY_Shift_L, Gdk.KEY_Shift_R,
        Gdk.KEY_Control_L, Gdk.KEY_Control_R,
        Gdk.KEY_Alt_L, Gdk.KEY_Alt_R,
        Gdk.KEY_Super_L, Gdk.KEY_Super_R,
        Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
        Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
        Gdk.KEY_Caps_Lock, Gdk.KEY_Num_Lock,
    ].includes(keyval);
}
