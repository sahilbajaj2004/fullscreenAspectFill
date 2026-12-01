import { computeScale, formatOsdLabel, getNextCycleMode } from '../modes.js';

function assert(cond, msg) {
    if (!cond)
        throw new Error(`Assertion failed: ${msg}`);
}

function assertClose(actual, expected, msg) {
    if (Math.abs(actual - expected) > 1e-4)
        throw new Error(`Assertion failed (${msg}): expected ${expected}, got ${actual}`);
}

// 16:10 display (1920x1200) with 16:9 crop -> 10/9 = 1.1111x
const s169 = computeScale('crop-16-9', 1920, 1200);
assertClose(s169.sx, 10 / 9, '16:10 -> 16:9 crop sx');
assertClose(s169.sy, 10 / 9, '16:10 -> 16:9 crop sy');
assert(formatOsdLabel('crop-16-9', s169) === 'Fill 16:9 Video (111%)', 'OSD label for 16:9');

// 16:10 display (2560x1600) with 21:9 cinema crop -> (21/9) / 1.6 = 1.4583x
const s219 = computeScale('crop-21-9', 2560, 1600);
assertClose(s219.sx, (21 / 9) / 1.6, '16:10 -> 21:9 crop sx');
assertClose(s219.sy, (21 / 9) / 1.6, '16:10 -> 21:9 crop sy');

// 16:10 display with stretch 16:9 -> sx = 1.0, sy = 10/9
const stretch = computeScale('stretch-16-9', 1920, 1200);
assertClose(stretch.sx, 1.0, 'stretch sx');
assertClose(stretch.sy, 10 / 9, 'stretch sy');

// Native 16:9 display (1920x1080) with 16:9 crop -> no-op 1.0x
const noop = computeScale('crop-16-9', 1920, 1080);
assertClose(noop.sx, 1.0, '16:9 display -> 16:9 no-op');
assertClose(noop.sy, 1.0, '16:9 display -> 16:9 no-op');

// Custom zoom
const custom = computeScale('custom', 1920, 1200, 125);
assertClose(custom.sx, 1.25, 'custom 125%');

// Cycle order
assert(getNextCycleMode('off') === 'crop-16-9', 'cycle off -> crop-16-9');
assert(getNextCycleMode('crop-16-9') === 'crop-21-9', 'cycle crop-16-9 -> crop-21-9');
assert(getNextCycleMode('crop-21-9') === 'stretch-16-9', 'cycle crop-21-9 -> stretch-16-9');
assert(getNextCycleMode('stretch-16-9') === 'off', 'cycle stretch-16-9 -> off');
assert(getNextCycleMode('custom') === 'off', 'cycle custom -> off');

print('All Fullscreen Aspect Fill tests passed!');
