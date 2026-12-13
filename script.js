(() => {
  'use strict';

  /* ================= 설정값 (바꾸고 싶으면 여기만 고치면 돼요) ================= */
  const TOTAL_LAPS = 10;       // 총 바퀴 수
  const MIX_LAPS = 7;          // 이 바퀴까지는 다 같이 섞여서 달림
  const MAX_PLAYERS = 20;
  const MIN_PLAYERS = 2;
  const INTRO_SEC = 6;         // 출발 전 "선수 소개" 시간(초)
  const T_MIX = 17;            // 7바퀴를 도는 데 걸리는 시간(초). 슬로모션까지 합쳐 레이스가 약 50초(20명 기준)에 끝나도록 맞춘 값
  const FINAL_SCALE = 0.85;    // 마지막 10바퀴째 전체 속도 (0.85 = 평소의 85% 속도)
  const SLOW = 0.33;           // 슬로모션 속도 (0.33 = 평소의 1/3 속도, 숫자가 작을수록 더 느려요)
  const SLOW_LEAD = 1.3;       // 첫 선수가 들어오기 몇 초(평소 속도 기준) 전부터 느려질지
  const END_P = TOTAL_LAPS;    // 이 진행도(10바퀴)에 닿으면 결승선 통과
  const ICONS = ['🏎️', '🚗', '🚌', '🚲', '🛵', '🚀', '🛹', '🚂', '🐎', '🐢',
                 '🐇', '🐆', '🐌', '🦆', '🐕', '🦖', '🏃', '🚶', '🏇', '🏊'];

  // 주소 뒤에 ?speed=10 을 붙이면 10배 빠르게 테스트할 수 있어요 (평소에는 필요 없음)
  const SPEED = (() => {
    const v = parseFloat(new URLSearchParams(location.search).get('speed'));
    return v > 0 ? Math.min(v, 60) : 1;
  })();

  /* ================= 화면 요소 ================= */
  const $ = (id) => document.getElementById(id);
  const els = {
    names: $('names'), startBtn: $('startBtn'), countInfo: $('countInfo'), msg: $('msg'),
    board: $('board'), cam: $('cam'), oval: $('oval'), laneLines: $('laneLines'),
    infoText: $('infoText'), slots: $('slots'), runners: $('runners'),
    startMark: $('startMark'), finishMark: $('finishMark'),
    slowTag: $('slowTag'), banner: $('banner'),
    chip: $('statusChip'), statusIcon: $('statusIcon'), statusText: $('statusText'),
    lapText: $('lapText'), timerText: $('timerText'),
    results: $('results'), rankList: $('rankList'),
    copyBtn: $('copyBtn'), copyMsg: $('copyMsg'), againBtn: $('againBtn'),
    muteBtn: $('muteBtn'),
    roster: $('roster'), rosterList: $('rosterList'), rosterCount: $('rosterCount'),
  };

  let state = 'idle';          // idle(대기) / running(달리는 중) / done(끝)
  let race = null;
  let racers = [];             // 화면에 있는 선수들 (대기 중 미리보기 + 레이스 중 공용)
  let slotCount = 0;
  let geo = null;              // 트랙 크기 정보
  let raf = 0;
  let bannerTimer = 0, camTimer = 0, copyTimer = 0;
  let introTimers = [];

  /* ================= 작은 도구들 ================= */
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /* 이름 칸 읽기: 줄바꿈·쉼표로 나누고, 앞뒤 빈칸/빈 줄은 버리고, 같은 이름은 (2) (3)... 붙이기 */
  function parseNames(text) {
    const raw = text.split(/[\n\r,，、;；\t]+/).map((s) => s.trim()).filter(Boolean);
    const used = new Set();
    let renamed = false;
    const names = raw.map((n) => {
      let name = n;
      let c = 2;
      while (used.has(name)) { name = `${n}(${c++})`; renamed = true; }
      used.add(name);
      return name;
    });
    return { names, renamed };
  }

  const pad = (n) => String(n).padStart(2, '0');
  const fmtTime = (sec) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;

  /* ================= 소리: 파일 없이 브라우저가 직접 만드는 음악과 효과음 ================= */
  const Sound = (() => {
    let ctx = null, master = null, musicBus = null, sfxBus = null, noiseBuf = null;
    let muted = false, timer = 0, mode = 'off', step = 0, nextTime = 0;
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);       // 건반 번호 → 소리 높이

    function ensure() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9; master.connect(ctx.destination);
        musicBus = ctx.createGain(); musicBus.gain.value = 0.34; musicBus.connect(master);
        sfxBus = ctx.createGain(); sfxBus.gain.value = 0.8; sfxBus.connect(master);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }

    function tone(freq, t, dur, o = {}) {
      const { type = 'square', vol = 0.15, attack = 0.005, release = 0.06, bus = musicBus, to = null } = o;
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + attack);
      g.gain.setValueAtTime(vol, t + Math.max(attack, dur - 0.01));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + release);
      osc.connect(g); g.connect(bus);
      osc.start(t); osc.stop(t + dur + release + 0.03);
    }

    function noise(t, dur, o = {}) {
      const { vol = 0.15, freq = 6000, type = 'highpass', bus = musicBus } = o;
      const src = ctx.createBufferSource(); src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(bus);
      src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
    }

    const kick = (t, v = 0.7) => tone(150, t, 0.12, { type: 'sine', vol: v, to: 45, release: 0.04 });

    /* ---- 곡 데이터 ---- */
    // 달리는 중: 경쾌한 C장조 (도 - 솔 - 라 - 파 코드가 돌아가며 반복)
    const RUN_ROOT = [36, 43, 45, 41];
    const RUN_BASS = { 0: 0, 3: 12, 6: 0, 8: 0, 11: 12, 14: 0 };
    const RUN_MEL = [
      [72, 0, 76, 0, 79, 0, 76, 0, 72, 0, 76, 0, 79, 76, 72, 0],
      [71, 0, 74, 0, 79, 0, 74, 0, 71, 0, 74, 0, 79, 74, 71, 0],
      [69, 0, 72, 0, 76, 0, 72, 0, 69, 0, 72, 0, 76, 72, 69, 0],
      [69, 0, 72, 0, 77, 0, 72, 0, 69, 0, 72, 77, 76, 0, 72, 0],
    ];
    // 마지막 바퀴: 더 빠르고 긴장감 있는 단조 (라 - 파 - 도 - 솔)
    const FIN_ROOT = [45, 41, 48, 43];
    const FIN_ARP = [[69, 72, 76, 81], [65, 69, 72, 77], [67, 72, 76, 79], [67, 71, 74, 79]];
    const FIN_PAT = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3];
    const DUR = { run: 60 / 128 / 4, final: 60 / 156 / 4, slow: 0.15 };   // 한 칸(16분음표)의 길이(초)

    function schedule(t) {
      if (mode === 'run') {
        const bar = Math.floor(step / 16) % 4, s = step % 16;
        if (s % 4 === 0) kick(t, 0.65);
        if (s === 4 || s === 12) noise(t, 0.12, { vol: 0.22, freq: 1800, type: 'bandpass' });
        if (s % 2 === 0) noise(t, 0.04, { vol: s % 4 === 2 ? 0.12 : 0.06, freq: 7000 });
        if (RUN_BASS[s] !== undefined) tone(hz(RUN_ROOT[bar] + RUN_BASS[s]), t, 0.14, { type: 'triangle', vol: 0.32 });
        const m = RUN_MEL[bar][s];
        if (m) tone(hz(m), t, 0.1, { type: 'square', vol: 0.07 });
      } else if (mode === 'final') {
        const bar = Math.floor(step / 16) % 4, s = step % 16;
        if (s % 4 === 0 || s === 14) kick(t, 0.7);
        if (s === 4 || s === 12) noise(t, 0.14, { vol: 0.3, freq: 1800, type: 'bandpass' });
        if (s % 2 === 0) noise(t, 0.03, { vol: 0.07, freq: 8000 });
        if (s % 2 === 0) tone(hz(FIN_ROOT[bar] + (s % 8 === 6 ? 12 : 0)), t, 0.09, { type: 'triangle', vol: 0.32 });
        tone(hz(FIN_ARP[bar][FIN_PAT[s]]), t, 0.07, { type: 'sawtooth', vol: 0.06 });
      } else if (mode === 'slow') {
        const s = step % 32;
        if (s % 8 === 0) tone(62, t, 0.12, { type: 'sine', vol: 0.95, to: 38, release: 0.1 });   // 두근
        if (s % 8 === 2) tone(55, t, 0.1, { type: 'sine', vol: 0.7, to: 34, release: 0.1 });     // 두근
        if (s === 0) {
          tone(55, t, 4.6, { type: 'sine', vol: 0.2, attack: 0.8, release: 0.6 });
          tone(82.4, t, 4.6, { type: 'sine', vol: 0.09, attack: 1.2, release: 0.6 });
        }
        if (s === 12 || s === 28) tone(hz(88), t, 0.3, { type: 'sine', vol: 0.07, release: 0.6 });
        if (s === 22) tone(hz(87), t, 0.3, { type: 'sine', vol: 0.07, release: 0.6 });
      }
    }

    function pump() {
      if (!ctx || mode === 'off') return;
      const now = ctx.currentTime;
      if (nextTime < now - 0.15) nextTime = now + 0.05;      // 탭이 잠시 멈췄다 돌아오면 따라잡지 않고 새로 시작
      while (nextTime < now + 0.15) {
        schedule(nextTime);
        nextTime += DUR[mode];
        step++;
      }
    }

    return {
      /* 출발 버튼을 누를 때 (브라우저는 클릭 후에만 소리를 허용해요) */
      unlock() { ensure(); },                   // 소리 준비 (출발 버튼을 누를 때)
      beep(f) {                                 // 카운트다운 "삑"
        if (!ctx) return;
        tone(f, ctx.currentTime + 0.01, 0.12, { type: 'square', vol: 0.13, bus: sfxBus });
      },
      begin() {                                 // 레이스 시작: 출발 "뿅!" + 음악
        if (!ensure()) return;
        mode = 'run'; step = 0; nextTime = ctx.currentTime + 0.05;
        clearInterval(timer);
        timer = setInterval(pump, 30);
        tone(784, ctx.currentTime + 0.01, 0.3, { type: 'square', vol: 0.15, bus: sfxBus, release: 0.15 });
      },
      setMode(m) {
        if (!ctx || mode === 'off' || m === mode) return;
        mode = m; step = 0; nextTime = ctx.currentTime + 0.05;
      },
      stopMusic() { clearInterval(timer); mode = 'off'; },
      arrive(big) {
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        if (big) [84, 88, 91, 96].forEach((m, i) => tone(hz(m), t + i * 0.07, 0.16, { type: 'triangle', vol: 0.28, bus: sfxBus, release: 0.25 }));
        else tone(hz(88), t, 0.08, { type: 'triangle', vol: 0.22, bus: sfxBus, release: 0.12 });
      },
      siren() {
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        for (let i = 0; i < 6; i++) tone(i % 2 ? 660 : 880, t + i * 0.2, 0.18, { type: 'square', vol: 0.13, bus: sfxBus, release: 0.03 });
      },
      whoosh() {
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        tone(900, t, 0.9, { type: 'sawtooth', vol: 0.07, bus: sfxBus, to: 90, release: 0.2 });
        noise(t, 0.8, { vol: 0.12, freq: 1500, type: 'bandpass', bus: sfxBus });
      },
      rumble() {                                // 지진 "쿠르릉"
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        noise(t, 2.6, { vol: 0.35, freq: 220, type: 'lowpass', bus: sfxBus });
        tone(70, t, 2.6, { type: 'sawtooth', vol: 0.12, bus: sfxBus, to: 38, release: 0.4 });
      },
      twist() {                                 // 대역전 "두둥!"
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        [392, 523, 659, 784].forEach((f, i) => tone(f, t + i * 0.07, 0.12, { type: 'square', vol: 0.12, bus: sfxBus, release: 0.05 }));
        tone(98, t, 0.5, { type: 'triangle', vol: 0.2, bus: sfxBus, release: 0.3 });
      },
      boing() {                                 // 넘어짐 "뽀잉~"
        if (!ctx) return;
        const t = ctx.currentTime + 0.01;
        tone(220, t, 0.45, { type: 'sine', vol: 0.2, bus: sfxBus, to: 880, release: 0.2 });
        tone(660, t + 0.5, 0.35, { type: 'sine', vol: 0.15, bus: sfxBus, to: 140, release: 0.2 });
      },
      fanfare() {
        if (!ctx) return;
        const t = ctx.currentTime + 0.05;
        [72, 76, 79, 84].forEach((m, i) => tone(hz(m), t + i * 0.13, 0.14, { type: 'square', vol: 0.12, bus: sfxBus, release: 0.1 }));
        [72, 76, 79, 84].forEach((m) => tone(hz(m), t + 0.6, 1.0, { type: 'triangle', vol: 0.12, bus: sfxBus, release: 0.5 }));
      },
      toggleMute() {
        muted = !muted;
        if (master) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.03);
        return muted;
      },
    };
  })();

  /* ================= 레이스 계획 (출발할 때 순위와 시간표를 미리 뽑아둠) ================= */
  function buildPlan(n) {
    const nF = Math.round(n * 0.25);     // 앞 그룹 인원
    const nB = Math.round(n * 0.25);     // 뒤 그룹 인원
    const groupOf = (r) => (r <= nF ? 'front' : r > n - nB ? 'back' : 'mid');

    // 도착 시각 (순위 순서대로): 앞 그룹 → 가운데 그룹 → 뒤 그룹
    const fin = [];
    fin[1] = T_MIX + rand(6, 6.6);
    for (let r = 2; r <= nF; r++) fin[r] = fin[r - 1] + rand(0.25, 0.45);
    let t = fin[nF];
    for (let r = nF + 1; r <= n; r++) {
      const g = groupOf(r), pg = groupOf(r - 1);
      if (g === pg) t += rand(0.25, 0.45);
      else if (pg === 'front' && g === 'mid') t += rand(2.2, 3.2);
      else if (pg === 'mid' && g === 'back') t += rand(1.6, 2.6);
      else t += rand(2.2, 3.2) + rand(1.6, 2.6);       // 앞 → 뒤 (가운데 그룹이 없을 때)
      fin[r] = t;
    }

    // 슬로모션 구간: 앞 그룹 / 뒤 그룹이 결승선에 들어오기 "딱 직전"부터 마지막 도착까지
    const slow = [
      [fin[1] - SLOW_LEAD, fin[nF] + 0.4],
      [fin[n - nB + 1] - SLOW_LEAD, fin[n] + 0.4],
    ];
    // ── 반전 3종 (눈에 보이는 연출일 뿐, 도착 시각과 최종 순위는 위에서 뽑은 그대로) ──
    const tw = {
      // ① 앞 그룹 역전: 1위가 뒤로 처졌다가 막판에 치고 올라오고, 앞 그룹 꼴찌(5위쯤)가 선두인 척함
      front: nF >= 2 ? { hero: 1, decoy: nF, amp: 0.42 } : null,
      // ② 뒤 그룹 넘어짐: 꼴찌가 뒤 그룹 선두로 달리다가 넘어져서 결국 꼴찌
      back: nB >= 2 ? { stumbler: n, hero: n - nB + 1, amp: 0.6, heroAmp: 0.7, s0: 0.6, fall: 0.3 } : null,
      // ③ 지진: 섞여 달리는 구간에서 트랙이 흔들리며 선수들이 뒤죽박죽 (끝나면 원래대로)
      quake: { t0: rand(7.5, 9.5), dur: 3.2 },
    };
    return { groupOf, fin, slow, tw };
  }

  const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  function quakeEnv(plan, t) {
    const q = plan.tw.quake, x = (t - q.t0) / q.dur;
    return x <= 0 || x >= 1 ? 0 : Math.pow(Math.sin(Math.PI * x), 2);
  }

  /* 선수 한 명의 "시간 → 진행도(바퀴 수, 0~10.4)" 함수 */
  function makePath(r, plan) {
    const a = T_MIX * rand(0.975, 1.025);                // 7바퀴 통과 시각 (선수마다 조금씩 다름)
    const w = {                                           // 섞여 달리는 느낌을 주는 속도 출렁임
      a1: rand(0.012, 0.025), k1: 2, s1: Math.random() < 0.5 ? 1 : -1,
      a2: rand(0.012, 0.025), k2: 3, s2: Math.random() < 0.5 ? 1 : -1,
    };
    const phaseA = (t) => {
      const u = Math.min(1, t / a);
      return MIX_LAPS * (u + w.s1 * w.a1 * Math.sin(w.k1 * Math.PI * u) + w.s2 * w.a2 * Math.sin(w.k2 * Math.PI * u));
    };
    const Tfin = plan.fin[r.rank];

    // 7바퀴까지는 섞여 달리고, 그 뒤로는 그룹마다 일정한 속도로 달림
    // (앞 그룹은 빠르게, 가운데 그룹은 보통, 뒤 그룹은 느리게 → 8바퀴째부터 3그룹으로 갈라짐)
    r.a = a; r.Tfin = Tfin;
    const tw = plan.tw;
    const qo = rand(-0.5, 0.5);                           // 지진 때 이 선수가 앞/뒤로 밀리는 정도
    // 반전용 "보이는 위치 보정": 시작과 끝에서는 0이라 도착 시각은 그대로
    let bump = null;
    if (tw.front && r.rank === tw.front.hero) {
      bump = (s) => -tw.front.amp * Math.pow(Math.sin(Math.PI * Math.sqrt(s)), 2);
    } else if (tw.front && r.rank === tw.front.decoy) {
      bump = (s) => tw.front.amp * Math.pow(Math.sin(Math.PI * Math.sqrt(s)), 2);
    } else if (tw.back && r.rank === tw.back.hero) {
      // 뒤 그룹 1등(16위쯤): 꼴찌권으로 처졌다가 막판에 대추격
      bump = (s) => -tw.back.heroAmp * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.75)), 2);
    } else if (tw.back && r.rank === tw.back.stumbler) {
      const { amp, s0, fall } = tw.back;
      bump = (s) => s <= s0 ? amp * Math.sin(Math.PI / 2 * s / s0) : amp * (1 - smooth((s - s0) / fall));
    }
    return (t) => {
      if (t <= a) return phaseA(t) + qo * quakeEnv(plan, t);
      if (t >= Tfin) return END_P;
      const s = (t - a) / (Tfin - a);
      return MIX_LAPS + (END_P - MIX_LAPS) * s + (bump ? bump(s) : 0);
    };
  }

  /* ================= 트랙 모양 계산 ================= */
  function layout() {
    const W = els.oval.clientWidth;
    if (!W) return;
    const H = Math.round(clamp(W * 0.5, 190, 460));
    const w = Math.round(H * 0.2);                       // 트랙 폭
    const is = Math.round(clamp(w * 0.4, 18, 30));       // 아이콘 크기
    const R = (H - w) / 2;                               // 중심선의 반지름
    const S = Math.max(0, (W - w) - 2 * R);              // 직선 구간 길이
    geo = { W, H, w, is, R, S, cx: W / 2, cy: H / 2 };

    els.oval.style.height = H + 'px';
    els.oval.style.setProperty('--w', w + 'px');
    els.oval.style.setProperty('--is', is + 'px');

    els.laneLines.textContent = '';
    for (let k = 1; k <= 3; k++) {
      const ln = el('div', 'laneline');
      const inset = (w * k / 4) + 'px';
      ln.style.cssText = `left:${inset};right:${inset};top:${inset};bottom:${inset}`;
      els.laneLines.appendChild(ln);
    }
    layoutSlots();
    placeMark(els.startMark, 0);
    placeMark(els.finishMark, 0);
  }

  /* 트랙 위의 한 점: u = 한 바퀴 중 위치(0~1, 출발선이 0), nrm = 폭 안에서의 위치(-1 안쪽 ~ 1 바깥쪽) */
  function pointAt(u, nrm) {
    const { R, S, cx, cy, w, is } = geo;
    const rr = R + nrm * (w / 2 - is * 0.6);
    const P = 2 * S + 2 * Math.PI * rr;
    let d = (((u % 1) + 1) % 1) * P;
    const h = S / 2, arc = Math.PI * rr;
    if (d < h) return { x: cx + d, y: cy + rr, a: 0 };
    d -= h;
    if (d < arc) { const f = d / rr; return { x: cx + h + rr * Math.sin(f), y: cy + rr * Math.cos(f), a: -f }; }
    d -= arc;
    if (d < S) return { x: cx + h - d, y: cy - rr, a: Math.PI };
    d -= S;
    if (d < arc) { const f = d / rr; return { x: cx - h - rr * Math.sin(f), y: cy - rr * Math.cos(f), a: Math.PI - f }; }
    d -= arc;
    return { x: cx - h + d, y: cy + rr, a: 0 };
  }

  function placeMark(mark, u) {
    if (!geo) return;
    const pt = pointAt(u, 0);
    mark.style.left = pt.x.toFixed(1) + 'px';
    mark.style.top = pt.y.toFixed(1) + 'px';
    mark.style.height = geo.w + 'px';
    mark.style.marginTop = -geo.w / 2 + 'px';
    mark.style.marginLeft = (mark === els.finishMark ? -4.5 : -1.5) + 'px';
    mark.style.transform = `rotate(${pt.a}rad)`;
  }

  /* 도착한 선수가 들어가는 가운데 칸 (잔디밭 안쪽) */
  function slotPos(rank) {
    const { w, W, H } = geo;
    const cols = 5;
    const rows = Math.max(1, Math.ceil(slotCount / cols));
    const infW = W - 2 * w, infH = H - 2 * w;
    const cw = (infW * 0.92) / cols, ch = (infH * 0.86) / rows;
    const x0 = w + infW * 0.04, y0 = w + infH * 0.07;
    const i = rank - 1, col = i % cols, row = Math.floor(i / cols);
    return {
      nx: x0 + cw * (col + 0.2), ny: y0 + ch * (row + 0.5),
      ix: x0 + cw * (col + 0.66), iy: y0 + ch * (row + 0.5),
    };
  }

  function layoutSlots() {
    els.slots.textContent = '';
    if (!geo) return;
    for (let r = 1; r <= slotCount; r++) {
      const p = slotPos(r);
      const no = el('span', 'slotno', String(r));
      no.style.left = p.nx + 'px'; no.style.top = p.ny + 'px';
      const dot = el('span', 'slotdot');
      dot.style.left = p.ix + 'px'; dot.style.top = p.iy + 'px';
      no.dataset.rank = r;
      els.slots.append(dot, no);
    }
    if (race) {
      for (const r of race.racers) if (r.done) moveToSlot(r);
      markSlots();
    }
  }

  function markSlots() {
    els.slots.querySelectorAll('.slotno').forEach((n) => {
      const rk = Number(n.dataset.rank);
      n.classList.toggle('on', !!race && race.racers.some((r) => r.done && r.rank === rk));
    });
  }

  function moveToSlot(r) {
    const p = slotPos(r.rank);
    r.el.style.left = p.ix.toFixed(1) + 'px';
    r.el.style.top = p.iy.toFixed(1) + 'px';
  }

  /* ================= 선수 그리기 ================= */
  function buildRunners(list) {
    els.runners.textContent = '';
    const frag = document.createDocumentFragment();
    const out = list.map((e, i) => {
      const r = el('div', 'runner');
      const icon = el('span', 'icon');
      icon.textContent = e.icon;
      icon.style.setProperty('--d', `-${(Math.random() * 0.42).toFixed(2)}s`);
      r.appendChild(icon);
      frag.appendChild(r);
      const col = i % 3, row = Math.floor(i / 3);
      return {
        i, el: r, icon: e.icon,
        nrm0: (col - 1) * 0.95,                     // 출발 줄서기: 폭 안에서 3칸
        p0: -(row * 0.017 + 0.004),                  // 출발선 뒤로 한 줄씩
        wf: rand(0.6, 1.5), wp: rand(0, Math.PI * 2),   // 좌우로 엇갈리며 달리는 움직임
        done: false, hot: false,
      };
    });
    els.runners.appendChild(frag);
    return out;
  }

  function placeRunner(r, u, nrm) {
    const pt = pointAt(u, nrm);
    r.el.style.left = pt.x.toFixed(1) + 'px';
    r.el.style.top = pt.y.toFixed(1) + 'px';
    r.el.style.zIndex = Math.round(pt.y);
  }

  function placeAtGrid() {
    if (!geo) return;
    for (const r of racers) placeRunner(r, r.p0, r.nrm0);
  }

  /* ================= 상태 / 안내 문구 ================= */
  function setStatus(s) {
    state = s;
    const map = {
      idle: ['chip chip-wait', '⏳', '대기 중'],
      intro: ['chip chip-wait', '🎤', '선수 소개'],
      running: ['chip chip-run', '🔥', '달리는 중'],
      done: ['chip chip-done', '🏁', '끝'],
    };
    const [cls, icon, text] = map[s];
    els.chip.className = cls;
    els.statusIcon.textContent = icon;
    els.statusText.textContent = text;
  }

  function setCamIdle() {
    const text = {
      idle: '출발 버튼을 누르면 레이스가 시작돼요',
      intro: '🎤 오늘의 선수들을 소개합니다! 곧 출발!',
      running: race && race.finalShown ? '🚨 FINAL ROUND! 마지막 바퀴, 이름은 결승선에서 공개!'
        : '🔥 달리는 중... 이름은 결승선에 들어올 때 공개!',
      done: '🎉 레이스 끝! 아래에서 순위표를 확인하세요',
    }[state];
    els.cam.className = 'cam';
    els.cam.textContent = text;
  }

  function resetHeader() {
    els.lapText.textContent = `0 / ${TOTAL_LAPS}바퀴`;
    els.timerText.textContent = '00:00';
  }

  /* 입력 칸 상태 점검 → 안내 문구, 출발 버튼 잠금 */
  function refreshSetup() {
    const { names, renamed } = parseNames(els.names.value);
    const n = names.length;
    let msg = '', info = false, ok = false;

    if (n === 0) msg = '이름을 입력해 주세요';
    else if (n < MIN_PLAYERS) msg = `최소 ${MIN_PLAYERS}명이 필요해요 (지금 ${n}명)`;
    else if (n > MAX_PLAYERS) msg = `최대 ${MAX_PLAYERS}명까지만 가능해요 (지금 ${n}명)`;
    else {
      ok = true;
      if (renamed) { msg = '같은 이름에는 (2)처럼 번호를 붙였어요'; info = true; }
    }

    els.countInfo.textContent = n ? `참가자 ${n}명` : '';
    els.msg.textContent = msg;
    els.msg.className = 'msg' + (info ? ' info' : '');
    els.startBtn.disabled = !ok || state === 'running' || state === 'intro';
    return { names, ok };
  }

  /* 대기 화면: 입력한 인원만큼 출발선에 줄 세워 보여줌 */
  function renderPreview(n) {
    const count = Math.min(n, MAX_PLAYERS);
    racers = buildRunners(Array.from({ length: count }, () => ({ icon: '❔' })));
    slotCount = count || MAX_PLAYERS;
    els.infoText.textContent = count ? `${count}명 출발 준비!` : '이름을 입력하세요';
    els.slots.textContent = '';
    layout();
    placeAtGrid();
  }

  function onInput() {
    const { names } = refreshSetup();
    if (state !== 'idle') return;       // 레이스 중/끝난 뒤에는 트랙 화면을 그대로 둠
    renderPreview(names.length);
  }

  /* ================= 레이스 진행 ================= */
  function startRace() {
    if (state === 'running' || state === 'intro') return;
    const { names, ok } = refreshSetup();
    if (!ok) return;

    clearTimeout(bannerTimer);
    clearTimeout(camTimer);
    cancelAnimationFrame(raf);
    els.banner.hidden = true;
    els.results.hidden = true;
    els.copyMsg.textContent = '';
    els.board.classList.remove('slowmo', 'final', 'quake');
    els.lapText.classList.remove('final');
    els.slowTag.hidden = true;
    race = null;                             // 이전 판 기록 비우기

    const n = names.length;
    const plan = buildPlan(n);
    const icons = shuffle(ICONS).slice(0, n);
    const order = shuffle([...names.keys()]);            // order[k] = (k+1)위가 될 선수
    const rankOf = [];
    order.forEach((idx, k) => { rankOf[idx] = k + 1; });

    racers = buildRunners(icons.map((icon) => ({ icon })));
    slotCount = n;
    els.infoText.textContent = '';
    layout();
    racers.forEach((r, i) => {
      r.name = names[i];
      r.rank = rankOf[i];
      r.group = plan.groupOf(r.rank);
      r.getP = makePath(r, plan);
    });

    race = {
      racers, plan, n,
      t: 0, scale: 1, shown: 0, last: performance.now(),
      flags: {}, finalShown: false, slowOn: false, endT: plan.fin[n] + 1.0,
    };

    // 1단계: 선수 소개 (캐릭터 + 이름) 6초, 마지막 3초는 카운트다운
    setStatus('intro');
    setCamIdle();
    Sound.unlock();                          // 출발 버튼을 누른 순간이라 브라우저가 소리를 허용해요
    els.names.disabled = true;
    els.startBtn.disabled = true;
    update(0);                               // 선수들을 출발선에 세워둠
    resetHeader();
    showRoster();
    els.roster.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const ms = (sec) => sec * 1000 / SPEED;
    clearIntroTimers();
    for (let k = 3; k >= 1; k--) {
      introTimers.push(setTimeout(() => countdown(k), ms(INTRO_SEC - k)));
    }
    introTimers.push(setTimeout(beginRace, ms(INTRO_SEC)));
  }

  function clearIntroTimers() {
    introTimers.forEach(clearTimeout);
    introTimers = [];
  }

  /* 선수 소개 화면: "캐릭터 + 참가자 이름" 카드가 차례대로 팡팡 나타남 */
  function showRoster() {
    els.rosterList.textContent = '';
    race.racers.forEach((r, i) => {
      const li = el('li', 'roster-item');
      li.style.animationDelay = `${(i * 0.14).toFixed(2)}s`;
      const nm = el('span', 'nm', r.name);
      nm.title = r.name;
      li.append(el('span', 'ico', r.icon), nm);
      els.rosterList.appendChild(li);
    });
    els.rosterCount.textContent = '';
    els.roster.hidden = false;
  }

  function countdown(k) {
    els.rosterCount.textContent = String(k);
    els.rosterCount.style.animation = 'none';
    void els.rosterCount.offsetWidth;
    els.rosterCount.style.animation = '';
    Sound.beep(523);
  }

  /* 2단계: 소개가 끝나면 레이스 시작 */
  function beginRace() {
    clearIntroTimers();
    els.roster.hidden = true;
    for (const r of race.racers) r.el.classList.add('running');
    setStatus('running');
    setCamIdle();
    Sound.begin();                           // 출발 소리 + 음악 시작
    race.last = performance.now();
    els.lapText.textContent = `1 / ${TOTAL_LAPS}바퀴`;
    els.timerText.textContent = '00:00';
    els.board.scrollIntoView({ behavior: 'smooth', block: 'start' });
    raf = requestAnimationFrame(tick);
  }

  function inSlow(t) {
    return race.plan.slow.some(([s, e]) => t >= s && t <= e);
  }

  function tick(now) {
    const dt = Math.min(0.25, Math.max(0, (now - race.last) / 1000));
    race.last = now;
    // 평소 1배속 → 마지막 10바퀴째에는 전체가 느려지고 → 결승선 직전엔 슬로모션
    const target = inSlow(race.t) ? SLOW : race.finalShown ? FINAL_SCALE : 1;
    race.scale += (target - race.scale) * Math.min(1, dt * 5);   // 부드럽게 느려지고 부드럽게 풀림
    race.t += dt * SPEED * race.scale;
    race.shown += dt * SPEED;

    const slow = race.scale < 0.45;       // 슬로모션 표시(어두운 테두리·태그)는 진짜 느릴 때만
    els.board.classList.toggle('slowmo', slow);
    els.slowTag.hidden = !slow;
    if (slow && !race.slowOn) Sound.whoosh();        // 슬로모션에 들어가는 순간 "슈웅"
    race.slowOn = slow;
    Sound.setMode(slow ? 'slow' : race.finalShown ? 'final' : 'run');   // 장면에 맞춰 음악이 바뀜

    update(race.t);
    if (race.t >= race.endT) { finishRace(); return; }
    raf = requestAnimationFrame(tick);
  }

  function update(t) {
    let maxP = 0;
    for (const r of race.racers) {
      if (r.done) { maxP = END_P; continue; }
      const p = r.getP(t);
      if (p >= END_P) { arrive(r); maxP = END_P; continue; }
      if (p > maxP) maxP = p;
      if (r.group === 'front' && !r.hot && p >= TOTAL_LAPS - 1) { r.hot = true; r.el.classList.add('hot'); }
      const k = Math.min(1, t / 4), kk = Math.min(1, t / 3);
      const qe = quakeEnv(race.plan, t);                    // 지진 중이면 좌우로도 마구 흔들림
      const nrm = Math.max(-0.95, Math.min(0.95, r.nrm0 * (1 - kk) + Math.sin(t * r.wf + r.wp) * 0.92 * kk + Math.sin(t * 11 + r.wp * 3) * 0.5 * qe));
      r.cur = p;
      placeRunner(r, p + r.p0 * (1 - k), nrm);
    }
    twists(t);
    els.lapText.textContent = `${Math.min(TOTAL_LAPS, Math.floor(maxP) + 1)} / ${TOTAL_LAPS}바퀴`;
    els.timerText.textContent = fmtTime(race.shown);
    if (!race.finalShown && maxP >= TOTAL_LAPS - 1) { race.finalShown = true; triggerFinalRound(); }
  }

  /* 반전 연출: 지진 / 앞 그룹 대역전 / 뒤 그룹 넘어짐 */
  function twists(t) {
    const tw = race.plan.tw, f = race.flags;
    const q = tw.quake;
    if (!f.quake && t >= q.t0) {
      f.quake = true;
      els.board.classList.add('quake');
      queueBanner('🌋 지진이다!! 🌋', 'twist', 2200);
      Sound.rumble();
    }
    if (f.quake && !f.quakeEnd && t >= q.t0 + q.dur) { f.quakeEnd = true; els.board.classList.remove('quake'); }

    if (tw.front && !f.flip) {
      const h = race.racers.find((r) => r.rank === tw.front.hero);
      const d = race.racers.find((r) => r.rank === tw.front.decoy);
      const s = (t - h.a) / (h.Tfin - h.a);
      if (s > 0.3 && (h.done || (!d.done && h.cur > d.cur))) {
        f.flip = true;
        queueBanner('😱 대역전!! 😱', 'twist', 1500);
        Sound.twist();
      }
    }
    if (tw.back && !f.chase) {
      const h = race.racers.find((r) => r.rank === tw.back.hero);
      const o = race.racers.find((r) => r.rank === tw.back.hero + 1);
      const s = (t - h.a) / (h.Tfin - h.a);
      if (s > 0.5 && (h.done || (!o.done && h.cur > o.cur))) {
        f.chase = true;
        queueBanner('🏃💨 뒤에서 대추격!', 'twist', 1400, true);
        Sound.twist();
      }
    }
    if (tw.back && !f.trip) {
      const b = race.racers.find((r) => r.rank === tw.back.stumbler);
      if (t >= b.a + tw.back.s0 * (b.Tfin - b.a) && !b.done) {
        f.trip = true;
        queueBanner('🤕 으악! 넘어졌다!', 'twist', 1700, true);
        b.el.classList.add('trip');
        setTimeout(() => b.el.classList.remove('trip'), 1400 / SPEED);
        Sound.boing();
      }
    }
  }

  /* 다른 알림(FINAL ROUND 등)이 떠 있으면 끝날 때까지 기다렸다가 보여줌 */
  function queueBanner(text, cls, ms, skipInSlow) {
    if (state !== 'running') return;
    if (skipInSlow && race.scale < 0.6) return;          // 슬로모션 중에는 문구 없이 움직임만 (긴장감 유지)
    if (els.banner.hidden) showBanner(text, cls, ms);
    else setTimeout(() => queueBanner(text, cls, ms, skipInSlow), 250 / SPEED);
  }

  /* 선수가 결승선을 통과: 가운데 칸으로 들어가고, 이름이 크게 뜸 */
  function arrive(r) {
    r.done = true;
    r.el.classList.remove('running', 'hot');
    r.el.classList.add('parked');
    r.el.style.zIndex = 1;
    moveToSlot(r);
    markSlots();
    showCam(r);
    Sound.arrive(r.group !== 'mid');
  }

  function showCam(r) {
    clearTimeout(camTimer);
    const big = r.group !== 'mid';          // 앞/뒤 그룹은 크게, 가운데 그룹은 작게
    els.cam.className = 'cam';
    els.cam.textContent = '';
    els.cam.append(el('span', 'rank', `${r.rank}위`), el('span', 'ico', r.icon), el('span', 'nm', r.name));
    void els.cam.offsetWidth;               // 애니메이션을 다시 처음부터 재생
    els.cam.className = `cam show ${big ? 'big' : 'small'}`;
    camTimer = setTimeout(() => { if (state === 'running') setCamIdle(); }, (big ? 2600 : 900) / SPEED);
  }

  /* 화면 가운데에 알림 문구를 잠깐 보여줌 */
  function showBanner(text, cls, ms) {
    els.banner.className = 'banner' + (cls ? ' ' + cls : '');
    els.banner.textContent = text;
    els.banner.hidden = false;
    els.banner.style.animation = 'none';
    void els.banner.offsetWidth;          // 애니메이션을 다시 처음부터 재생
    els.banner.style.animation = '';
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { els.banner.hidden = true; }, ms / SPEED);
  }

  /* 선두가 마지막 10바퀴째에 들어서면 "FINAL ROUND" 알림 */
  function triggerFinalRound() {
    if (!els.banner.hidden && state === 'running') {       // 다른 알림(대역전 등)이 떠 있으면 끝난 뒤에
      setTimeout(triggerFinalRound, 200 / SPEED);
      return;
    }
    showBanner('🚨 FINAL ROUND! 🚨', 'final', 4000);      // 4초 동안 크게 보여줌
    Sound.siren();
    els.board.classList.add('final');
    els.lapText.classList.add('final');
    if (!els.cam.classList.contains('show')) setCamIdle();
  }

  function finishRace() {
    cancelAnimationFrame(raf);
    for (const r of race.racers) if (!r.done) arrive(r);
    els.board.classList.remove('slowmo', 'final', 'quake');
    els.lapText.classList.remove('final');
    els.slowTag.hidden = true;
    els.lapText.textContent = `${TOTAL_LAPS} / ${TOTAL_LAPS}바퀴`;
    setStatus('done');
    Sound.stopMusic();
    Sound.fanfare();                         // 끝! 빵빠레
    els.names.disabled = false;
    refreshSetup();
    setTimeout(() => { if (state === 'done') setCamIdle(); }, 3300 / SPEED);
    showResults();
  }

  function sortedRacers() {
    return race.racers.slice().sort((x, y) => x.rank - y.rank);
  }

  function showResults() {
    els.rankList.textContent = '';
    for (const r of sortedRacers()) {
      const li = el('li', r.rank <= 3 ? 'top3' : '');
      const medal = ['🥇', '🥈', '🥉'][r.rank - 1];
      li.append(el('span', 'rk', `${medal ? medal + ' ' : ''}${r.rank}위`), el('span', 'ic', r.icon), el('span', 'rn', r.name));
      els.rankList.appendChild(li);
    }
    els.results.hidden = false;
    els.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ================= 순위표 복사 / 다시 하기 ================= */
  function rankText() {
    return sortedRacers().map((r) => `${r.rank}위 ${r.name}`).join('\n');
  }

  async function copyRanks() {
    const text = rankText();
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
    }
    els.copyMsg.textContent = ok ? '복사했어요! 붙여 넣기 하세요' : '복사에 실패했어요. 순위표를 직접 드래그해서 복사해 주세요';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { els.copyMsg.textContent = ''; }, 3500);
  }

  function resetToWaiting() {
    cancelAnimationFrame(raf);
    clearTimeout(bannerTimer);
    clearTimeout(camTimer);
    els.banner.hidden = true;
    els.results.hidden = true;
    els.copyMsg.textContent = '';
    els.board.classList.remove('slowmo', 'final', 'quake');
    els.lapText.classList.remove('final');
    els.slowTag.hidden = true;
    race = null;
    clearIntroTimers();
    els.roster.hidden = true;
    Sound.stopMusic();
    setStatus('idle');
    setCamIdle();
    els.names.disabled = false;
    resetHeader();
    const { names } = refreshSetup();
    renderPreview(names.length);
    document.querySelector('.setup').scrollIntoView({ behavior: 'smooth', block: 'start' });
    els.startBtn.focus({ preventScroll: true });
  }

  /* ================= 시작 ================= */
  els.names.addEventListener('input', onInput);
  els.startBtn.addEventListener('click', startRace);
  els.copyBtn.addEventListener('click', copyRanks);
  els.againBtn.addEventListener('click', resetToWaiting);

  // 🔊 소리 켜기/끄기 (음악과 효과음이 모두 켜지고 꺼져요. 레이스 도중에도 누를 수 있어요)
  els.muteBtn.addEventListener('click', () => {
    const muted = Sound.toggleMute();
    els.muteBtn.textContent = muted ? '🔇' : '🔊';
    els.muteBtn.setAttribute('aria-pressed', String(muted));
    els.muteBtn.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
  });

  // 화면 크기가 바뀌면 트랙을 다시 계산
  let resizeTimer = 0;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layout();
      if (state === 'running') update(race.t);
      else if (state === 'idle') placeAtGrid();
    }, 60);
  }).observe(els.oval);

  setStatus('idle');
  setCamIdle();
  resetHeader();
  onInput();
})();
