import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeWindAudioParams } from './SoundEngine';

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
});
