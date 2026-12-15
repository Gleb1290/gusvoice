const luckSound = (() => {
  const lengths = [3.8, 1.2, 2.35, 1.1, 1.8, 2.5];
  const active = new Set(), tau = 2 * Math.PI;
  let rate, bank = [];

  function render(ctx, i) {
    const buffer = ctx.createBuffer(1, Math.round(rate * lengths[i]), rate);
    const pcm = buffer.getChannelData(0);
    let seed = 19381 + i * 9013;
    function layer(at, len, amp, attack, sample) {
      const first = Math.round(at * rate);
      const count = Math.round(len * rate);
      for (let j = 0; j < count && first + j < pcm.length; j++) {
        const u = j / count;
        const x = Math.min(1, u / attack);
        pcm[first + j] += amp * x * x * (3 - 2 * x)
          * Math.min(1, (1 - u) / (1 - attack)) ** 2 * sample(j / rate, u);
      }
    }
    function air(at, len, amp, attack, low, high, end, flutter = 0) {
      const pole = hz => 1 - Math.exp(-tau * hz / rate);
      const bass = pole(low), top = pole(high), delta = pole(end) - top;
      let a = 0, b = 0, body = 0, life = 0;
      layer(at, len, amp, attack, (t, u) => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        a += (seed / 2147483648 - a) * (top + delta * u);
        b += (a - b) * bass;
        const airBand = 3 * (a - b) * (1 + flutter * Math.sin(31 * t + .7 * Math.sin(19 * t)));
        if (i !== 0) return airBand;
        body += (airBand - body) * (top + delta * u);
        life += (body - life) * Math.min(.95,1.8 * (top + delta * u));
        return .16 * body + 1.26 * life;
      });
    }
    function ring(at, len, amp, attack, from, to, modes, bend = 0) {
      layer(at, len, amp, attack, (t, u) => {
        const p = tau * t * (from + (to - from) * u * u * (1 - u / 2))
          + bend * (Math.sin(17 * t) + .28 * Math.sin(43 * t));
        let v = 0;
        for (const [ratio, weight, damping] of modes)
          v += weight * Math.exp(-damping * u) * Math.sin(ratio * p);
        return v;
      });
    }
    const throat = [[1,.53,0],[2,.31,.8],[3,.24,1.4],[5,.09,3]];
    const metal = [[1,.46,1],[1.49,.22,2],[2.37,.19,4],[3.82,.12,7]];
    switch (i) {
      case 0:
        air(.045,2.52,.144,.35,31,260,131,.21);
        air(.33,1.83,.112,.26,62,613,213,.12);
        air(.614,1.82,.047,.097,421,2760,503,.136);
        air(.66,1.56,.061,.16,99,1240,543,.064);
        air(.96,1.84,.045,.58,272,1517,931,.26);
        for (let j = 0; j < 12; j++) {
          const at = 1.28 + .059 * j + .009 * (j % 3);
          air(at,.105,.012 - .00094 * j,.1,850,4053,1600);
          ring(at,.068,.007,.07,514 + (j*237)%661,751+(j*221)%749,[[1,1,1]],.042);
        }
        // Low call carries across the inlet, followed by two successively darker reflections.
        for(const [lag,gain,dark] of [[0,1,1],[.133,.245,.691],[.308,.155,.48]]){
          let phi=0;
          layer(1.02+lag,2.465,.070*gain,.284,(t,u)=>{
            const hz=123+31*Math.exp(-((u-.289)**2)/.019)-68*u+14*Math.sin(7.7*u)+3.3*Math.sin(9.37*t+.49*Math.sin(15.*t))+.95*Math.sin(22.1*t);
            phi+=tau*hz/rate;
            const formant=.28+.64*Math.exp(-((u-.31)**2)/.083);
            return (.54+.24*u)*Math.sin(phi)+(.34-.15*u)*Math.sin(2.001*phi)+
                   dark*formant*(.285*Math.sin(3.008*phi)+.064*Math.sin(4.009*phi));
          });
        }
        ring(1.29,1.53,.014,.283,248,112,[[1,.68,.53],[2,.19,.3]],.38);
        air(1.56,2.19,.043,.26,44,352,155,.34);
        ring(2.1,1.7,.036,.34,66,84,throat,.26);
        break;
      case 1:
        for (const [at, hz] of [[.02,510],[.085,786],[.16,650],[.26,1010]]) {
          air(at,.064,.061,.14,720,5100,1800);
          ring(at,.86,.066,.034,hz,hz*.987,metal);
        }
        break;
      case 2:
        air(0,2.35,.17,.42,50,550,180,.19);
        air(.22,1.92,.11,.37,310,3500,680,.26);
        air(.72,1.62,.052,.25,1100,4800,1450,.31);
        break;
      case 3:
        air(.01,.68,.066,.14,400,5400,500,.17);
        ring(.035,1.06,.042,.12,1380,295,metal,.65);
        break;
      case 4:
        air(0,1.8,.12,.33,75,980,240,.34);
        for (const at of [.12,.28,.46,.91,1.07])
          air(at,.19,.11,.14,175,2450,720,.26);
        break;
      case 5:
        ring(.16,.88,.059,.19,147,134,throat,.48);
        ring(1.04,1.46,.052,.23,132,111,throat,.43);
        air(.19,2.26,.035,.25,62,550,210,.17);
        break;
    }
    for (let j = 0; j < pcm.length; j++) pcm[j] = .117 * Math.tanh(pcm[j] / .15);
    return buffer;
  }

  return {
    cue(i) {
      if (!sound || !audio || !Number.isInteger(i) || !lengths[i] || audio.state === 'closed') return;
      const ctx = audio;
      if (rate !== ctx.sampleRate) { rate = ctx.sampleRate; bank = []; }
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = bank[i] ??= render(ctx, i);
      const cut = () => {
        const now = ctx.currentTime;
        gain.gain.setValueAtTime(1, now);
        gain.gain.linearRampToValueAtTime(0, now + .004);
        src.stop(now + .004);
        active.delete(cut);
      };
      src.connect(gain).connect(masterBus());
      src.onended = () => active.delete(cut);
      active.add(cut);
      src.start(ctx.currentTime);
    },
    mute() { for (const cut of active) cut(); }
  };
})();

;
'use strict';
const $=id=>document.getElementById(id),icon=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
