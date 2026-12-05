import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeWindAudioParams,
  computeWindAudioParamsInto,
  getBgmModeConfig,
} from './SoundEngine';

describe('SoundEngine - computeWindAudioParams', () => {
  it('silences wind and resets cutoff to 200Hz when inactive', () => {
    const res = computeWindAudioParams(78, true, false);
    assert.equal(res.cutoffHz, 200);
    assert.equal(res.gain, 0);
  });

  it('scales cutoff frequency monotonically between 200Hz and 1800Hz with speed and boost', () => {
    const hover = computeWindAudioParams(0, false, true);
    const cruise = computeWindAudioParams(38, false, true);
    const boost = computeWindAudioParams(78, true, true);
    const ringBoost = computeWindAudioParams(96, true, true);

    assert.equal(hover.cutoffHz, 200);
    assert.ok(cruise.cutoffHz > hover.cutoffHz);
    assert.ok(boost.cutoffHz > cruise.cutoffHz);
    assert.ok(boost.cutoffHz <= 1800);
    assert.equal(ringBoost.cutoffHz, 1800);

    assert.ok(hover.gain > 0);
    assert.ok(cruise.gain > hover.gain);
    assert.ok(boost.gain > cruise.gain);
  });

  it('writes identical values in-place via Zero-GC computeWindAudioParamsInto', () => {
    const scratch = { cutoffHz: 0, gain: 0 };
    const ref = computeWindAudioParamsInto(52, true, true, scratch);
    const pure = computeWindAudioParams(52, true, true);
    assert.equal(ref, scratch);
    assert.deepEqual(scratch, pure);
  });
});

describe('SoundEngine - getBgmModeConfig', () => {
  it('returns distinct escalating BPM and layer configurations for NONE, NORMAL, BOSS_P1, and BOSS_P2', () => {
    const none = getBgmModeConfig('NONE');
    const normal = getBgmModeConfig('NORMAL');
    const bossP1 = getBgmModeConfig('BOSS_P1');
    const bossP2 = getBgmModeConfig('BOSS_P2');

    assert.equal(none.bpm, 0);
    assert.equal(none.stepDurationSec, 0);

    assert.equal(normal.bpm, 132);
    assert.equal(normal.hasKick, false);
    assert.equal(normal.hasPad, false);
    assert.equal(normal.hasLead, false);

    assert.equal(bossP1.bpm, 146);
    assert.equal(bossP1.hasKick, true);
    assert.equal(bossP1.hasPad, true);
    assert.equal(bossP1.hasLead, false);
    assert.ok(bossP1.stepDurationSec < normal.stepDurationSec);

    assert.equal(bossP2.bpm, 158);
    assert.equal(bossP2.hasKick, true);
    assert.equal(bossP2.hasPad, true);
    assert.equal(bossP2.hasLead, true);
    assert.equal(bossP2.hasOffbeatHat, true);
    assert.ok(bossP2.stepDurationSec < bossP1.stepDurationSec);
  });
});
