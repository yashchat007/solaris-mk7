import { HudState } from './types';

const ARC_LEN = 315;
const ULT_ARC_LEN = 212;

export class HudController {
  private readonly hudEl = document.getElementById('hud')!;
  private readonly startOverlay = document.getElementById('start-overlay')!;
  private readonly gameOverOverlay = document.getElementById('gameover-overlay')!;
  private readonly damageVignette = document.getElementById('damage-vignette')!;

  private readonly scoreEl = document.getElementById('hud-score')!;
  private readonly waveEl = document.getElementById('hud-wave')!;
  private readonly comboEl = document.getElementById('hud-combo')!;
  private readonly comboBarEl = document.getElementById('hud-combo-bar')!;
  private readonly speedEl = document.getElementById('hud-speed')!;
  private readonly altEl = document.getElementById('hud-alt')!;
  private readonly armorNumEl = document.getElementById('hud-armor-num')!;
  private readonly reactorNumEl = document.getElementById('hud-reactor-num')!;
  private readonly armorArc = document.getElementById('armor-arc')!;
  private readonly reactorArc = document.getElementById('reactor-arc')!;
  private readonly machBadge = document.getElementById('hud-mach')!;
  private readonly overheatBadge = document.getElementById('hud-overheat')!;
  private readonly bannerEl = document.getElementById('hud-banner')!;

  // Ultimate arc elements
  private readonly ultWidget = document.getElementById('ult-widget')!;
  private readonly ultArc = document.getElementById('ult-arc')!;
  private readonly ultLabelEl = document.getElementById('hud-ult-label')!;
  private readonly ultPctEl = document.getElementById('hud-ult-pct')!;

  // Boss Carrier integrity HUD
  private readonly bossHudEl = document.getElementById('boss-hud')!;
  private readonly bossBarFill = document.getElementById('boss-bar-fill')!;
  private readonly bossPips: HTMLElement[] = [
    document.getElementById('boss-pip-0')!,
    document.getElementById('boss-pip-1')!,
    document.getElementById('boss-pip-2')!,
    document.getElementById('boss-pip-3')!,
  ];

  // Reticle & multi-missile lock diamonds
  private readonly reticleEl = document.getElementById('reticle')!;
  private readonly hitMarkerEl = document.getElementById('hit-marker')!;
  private readonly lockBracketEl = document.getElementById('lock-bracket')!;
  private readonly missileDiamonds: HTMLElement[] = [
    document.getElementById('missile-lock-0')!,
    document.getElementById('missile-lock-1')!,
    document.getElementById('missile-lock-2')!,
    document.getElementById('missile-lock-3')!,
  ];

  private readonly goScoreEl = document.getElementById('go-score')!;
  private readonly goBestEl = document.getElementById('go-best')!;
  private readonly goWaveEl = document.getElementById('go-wave')!;
  private readonly goKillsEl = document.getElementById('go-kills')!;
  private readonly goComboEl = document.getElementById('go-combo')!;

  private readonly playBtn = document.getElementById('play-btn')!;
  private readonly restartBtn = document.getElementById('restart-btn')!;
  private readonly muteBtn = document.getElementById('mute-btn')!;
  private readonly muteIcon = document.getElementById('mute-icon')!;

  constructor(handlers: { onPlay: () => void; onRestart: () => void; onToggleMute: () => boolean }) {
    this.playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onPlay();
    });
    this.restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onRestart();
    });
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = handlers.onToggleMute();
      this.muteIcon.textContent = muted ? 'OFF' : 'SND';
    });
  }

  public update(s: HudState): void {
    const showHud = s.phase === 'playing';
    this.hudEl.classList.toggle('hidden', !showHud);
    this.startOverlay.classList.toggle('hidden', s.phase !== 'start');
    this.gameOverOverlay.classList.toggle('hidden', s.phase !== 'gameover');

    document.body.style.cursor = showHud ? 'none' : 'default';
    this.damageVignette.style.opacity = s.damageFlash.toFixed(2);

    if (s.phase === 'gameover') {
      this.goScoreEl.textContent = Math.floor(s.score).toLocaleString();
      this.goBestEl.textContent = Math.floor(s.bestScore).toLocaleString();
      this.goWaveEl.textContent = String(s.wave);
      this.goKillsEl.textContent = String(s.kills);
      this.goComboEl.textContent = `x${s.maxCombo}`;
      return;
    }

    if (!showHud) return;

    this.scoreEl.textContent = String(Math.floor(s.score)).padStart(6, '0');
    this.waveEl.textContent = `WAVE ${String(s.wave).padStart(2, '0')}`;
    this.comboEl.textContent = `x${s.combo}`;
    this.comboBarEl.style.width = `${Math.max(0, Math.min(100, s.comboTimer * 100)).toFixed(1)}%`;

    this.speedEl.textContent = String(Math.round(s.speedKmh));
    this.altEl.textContent = String(Math.round(s.altitudeM));

    const armorPct = Math.max(0, Math.min(100, s.armor));
    this.armorNumEl.textContent = String(Math.round(armorPct));
    this.armorArc.setAttribute('stroke-dashoffset', (ARC_LEN * (1 - armorPct / 100)).toFixed(1));
    this.armorArc.classList.toggle('low', armorPct < 30);
    this.armorArc.classList.toggle('warn', armorPct >= 30 && armorPct < 55);

    const reactorPct = Math.max(0, Math.min(100, s.reactor));
    this.reactorNumEl.textContent = String(Math.round(reactorPct));
    this.reactorArc.setAttribute('stroke-dashoffset', (ARC_LEN * (1 - reactorPct / 100)).toFixed(1));
    this.reactorArc.classList.toggle('warn', s.overheated || reactorPct < 20);

    this.machBadge.classList.toggle('active', s.afterburnerActive);
    this.overheatBadge.classList.toggle('active', s.overheated && !s.afterburnerActive);

    // Compact Ultimate Arc
    const ultPct = Math.max(0, Math.min(100, s.ultCharge));
    const ultReady = ultPct >= 100;
    this.ultWidget.classList.toggle('ready', ultReady || s.ultActive);
    this.ultArc.setAttribute('stroke-dashoffset', (ULT_ARC_LEN * (1 - ultPct / 100)).toFixed(1));
    if (s.ultActive) {
      this.ultLabelEl.textContent = 'LASER SWEEP';
      this.ultPctEl.textContent = 'ACTIVE';
    } else if (ultReady) {
      this.ultLabelEl.textContent = '[Q] DUAL LASER';
      this.ultPctEl.textContent = 'READY';
    } else {
      this.ultLabelEl.textContent = 'DUAL LASER';
      this.ultPctEl.textContent = `${Math.floor(ultPct)}%`;
    }

    // Boss Carrier Integrity Bar
    this.bossHudEl.classList.toggle('active', s.bossActive);
    if (s.bossActive) {
      this.bossBarFill.style.width = `${Math.max(0, Math.min(100, s.bossHpRatio * 100)).toFixed(1)}%`;
      for (let i = 0; i < this.bossPips.length; i++) {
        this.bossPips[i].classList.toggle('alive', i < s.bossTurbinesAlive);
      }
    }

    // Banner callout
    if (s.bannerAlpha > 0.02) {
      this.bannerEl.textContent = s.bannerText;
      this.bannerEl.style.opacity = s.bannerAlpha.toFixed(2);
    } else {
      this.bannerEl.style.opacity = '0';
    }

    // Dynamic reticle & target lock
    this.reticleEl.style.left = `${s.reticleX}px`;
    this.reticleEl.style.top = `${s.reticleY}px`;
    this.reticleEl.classList.toggle('scanning', s.missileScanning);
    this.hitMarkerEl.style.opacity = s.hitMarker.toFixed(2);

    this.lockBracketEl.classList.toggle('active', s.lockedTarget && !s.missileScanning);
    if (s.lockedTarget) {
      this.lockBracketEl.style.left = `${s.lockX}px`;
      this.lockBracketEl.style.top = `${s.lockY}px`;
    }

    // 4 Animated Red Diamond Missile Lock Brackets
    for (let i = 0; i < this.missileDiamonds.length; i++) {
      const mLock = s.missileLocks[i];
      const el = this.missileDiamonds[i];
      if (mLock && mLock.active) {
        el.classList.add('active');
        el.style.left = `${mLock.x}px`;
        el.style.top = `${mLock.y}px`;
      } else {
        el.classList.remove('active');
      }
    }
  }
}
