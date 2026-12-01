/**
 * Pure aspect-ratio mode definitions and scaling math.
 * Shared between extension.js and prefs.js (no shell/GTK imports).
 */

export const MODES = [
    {
        id: 'off',
        label: 'Normal (Off)',
        shortLabel: 'Normal',
    },
    {
        id: 'crop-16-9',
        label: '16:9 Video → Fill Screen (Crop)',
        shortLabel: 'Fill 16:9 Video',
        targetAspect: 16 / 9,
    },
    {
        id: 'crop-21-9',
        label: '21:9 Cinema → Fill Screen (Crop)',
        shortLabel: 'Fill 21:9 Video',
        targetAspect: 21 / 9,
    },
    {
        id: 'stretch-16-9',
        label: '16:9 Video → Stretch to Fill',
        shortLabel: 'Stretch 16:9 Video',
        targetAspect: 16 / 9,
        stretchOnly: true,
    },
    {
        id: 'custom',
        label: 'Custom Zoom',
        shortLabel: 'Custom',
    },
];

export const CYCLE_ORDER = ['off', 'crop-16-9', 'crop-21-9', 'stretch-16-9'];

export function getMode(modeId) {
    return MODES.find(m => m.id === modeId) ?? MODES[0];
}

export function getNextCycleMode(currentModeId) {
    const idx = CYCLE_ORDER.indexOf(currentModeId);
    if (idx === -1)
        return 'off';
    return CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
}

/**
 * Compute uniform or stretch scale factors so a target video aspect ratio
 * fills a monitor of (monitorWidth x monitorHeight).
 */
export function computeScale(modeId, monitorWidth, monitorHeight, customZoomPercent = 111) {
    const mode = getMode(modeId);
    if (mode.id === 'off' || monitorWidth <= 0 || monitorHeight <= 0)
        return { sx: 1.0, sy: 1.0 };

    if (mode.id === 'custom') {
        const s = Math.max(1.0, Math.min(2.0, customZoomPercent / 100));
        return { sx: s, sy: s };
    }

    const monitorAspect = monitorWidth / monitorHeight;
    const targetAspect = mode.targetAspect;
    if (!targetAspect)
        return { sx: 1.0, sy: 1.0 };

    const ratio = Math.max(targetAspect / monitorAspect, monitorAspect / targetAspect);
    if (Math.abs(ratio - 1.0) < 0.01)
        return { sx: 1.0, sy: 1.0 };

    if (mode.stretchOnly) {
        if (monitorAspect < targetAspect)
            return { sx: 1.0, sy: targetAspect / monitorAspect };
        return { sx: monitorAspect / targetAspect, sy: 1.0 };
    }

    return { sx: ratio, sy: ratio };
}

export function formatOsdLabel(modeId, scale) {
    const mode = getMode(modeId);
    if (mode.id === 'off' || (Math.abs(scale.sx - 1.0) < 0.005 && Math.abs(scale.sy - 1.0) < 0.005))
        return 'Normal (100%)';

    if (mode.stretchOnly) {
        const pctY = Math.round(scale.sy * 100);
        const pctX = Math.round(scale.sx * 100);
        return `${mode.shortLabel} (${pctX}% × ${pctY}%)`;
    }

    return `${mode.shortLabel} (${Math.round(scale.sx * 100)}%)`;
}
