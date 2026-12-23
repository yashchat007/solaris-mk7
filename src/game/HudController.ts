import { GameSettings, GraphicsQuality, HudState, LeaderboardEntry, SuitTier } from './types';

const ARC_LEN = 315;
const ULT_ARC_LEN = 212;

export interface HudHandlers {
  onPlay: () => void;
  onRestart: () => void;
  onResume: () => void;
  onToggleMute: () => boolean;
  onSettingsChange: (settings: GameSettings) => void;
}

export class HudController {
  private readonly hudEl = document.getElementById('hud')!;
  private readonly startOverlay = document.getElementById('start-overlay')!;
  private readonly pauseOverlay = document.getElementById('pause-overlay')!;
  private readonly gameOverOverlay = document.getElementById('gameover-overlay')!;
  private readonly webglErrorOverlay = document.getElementById('webgl-error-overlay')!;
  private readonly webglErrorMsg = document.getElementById('webgl-error-msg')!;
  private readonly speedLinesEl = document.getElementById('speed-lines')!;
  private readonly damageVignette = document.getElementById('damage-vignette')!;

  private readonly scoreEl = document.getElementById('hud-score')!;
  private readonly tierBadgeEl = document.getElementById('hud-tier-badge')!;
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

  private readonly ultWidget = document.getElementById('ult-widget')!;
  private readonly ultArc = document.getElementById('ult-arc')!;
  private readonly ultLabelEl = document.getElementById('hud-ult-label')!;
  private readonly ultPctEl = document.getElementById('hud-ult-pct')!;
  private readonly rollPipEl = document.getElementById('roll-pip')!;

  private readonly threatLeftEl = document.getElementById('threat-left')!;
  private readonly threatRightEl = document.getElementById('threat-right')!;
  private readonly threatTopEl = document.getElementById('threat-top')!;
  private readonly threatBottomEl = document.getElementById('threat-bottom')!;

  private readonly bossHudEl = document.getElementById('boss-hud')!;
  private readonly bossBarFill = document.getElementById('boss-bar-fill')!;
  private readonly bossPips: HTMLElement[] = [
    document.getElementById('boss-pip-0')!,
    document.getElementById('boss-pip-1')!,
    document.getElementById('boss-pip-2')!,
    document.getElementById('boss-pip-3')!,
  ];

  private readonly reticleEl = document.getElementById('reticle')!;
  private readonly hitMarkerEl = document.getElementById('hit-marker')!;
  private readonly lockBracketEl = document.getElementById('lock-bracket')!;
  private readonly missileDiamonds: HTMLElement[] = [
    document.getElementById('missile-lock-0')!,
    document.getElementById('missile-lock-1')!,
    document.getElementById('missile-lock-2')!,
    document.getElementById('missile-lock-3')!,
    document.getElementById('missile-lock-4')!,
    document.getElementById('missile-lock-5')!,
    document.getElementById('missile-lock-6')!,
    document.getElementById('missile-lock-7')!,
  ];

  private readonly goScoreEl = document.getElementById('go-score')!;
  private readonly goBestEl = document.getElementById('go-best')!;
  private readonly goWaveEl = document.getElementById('go-wave')!;
  private readonly goKillsEl = document.getElementById('go-kills')!;
  private readonly goComboEl = document.getElementById('go-combo')!;
  private readonly goAccEl = document.getElementById('go-acc')!;
  private readonly goLowPassEl = document.getElementById('go-lowpass')!;
  private readonly goGradeEl = document.getElementById('go-grade')!;
  private readonly goLeaderboardEl = document.getElementById('go-leaderboard')!;

  private readonly playBtn = document.getElementById('play-btn')!;
  private readonly restartBtn = document.getElementById('restart-btn')!;
  private readonly resumeBtn = document.getElementById('resume-btn')!;
  private readonly pauseRestartBtn = document.getElementById('pause-restart-btn')!;
  private readonly muteBtn = document.getElementById('mute-btn')!;
  private readonly muteIcon = document.getElementById('mute-icon')!;

  private readonly masterVolInput = document.getElementById('opt-master-vol') as HTMLInputElement;
  private readonly masterVolVal = document.getElementById('opt-master-val')!;
  private readonly sfxVolInput = document.getElementById('opt-sfx-vol') as HTMLInputElement;
  private readonly sfxVolVal = document.getElementById('opt-sfx-val')!;
  private readonly mouseSensInput = document.getElementById('opt-mouse-sens') as HTMLInputElement;
  private readonly mouseSensVal = document.getElementById('opt-sens-val')!;
  private readonly invertYInput = document.getElementById('opt-invert-y') as HTMLInputElement;
  private readonly graphicsSelect = document.getElementById('opt-graphics') as HTMLSelectElement;

  // Cached values to skip redundant DOM writes
  private lastPhase = '';
  private lastSuitTier: SuitTier | 0 = 0;
  private lastMuted: boolean | null = null;
  private lastScoreStr = '';
  private lastWaveStr = '';
  private lastComboStr = '';
  private lastSpeedStr = '';
  private lastAltStr = '';
  private lastArmorNum = -1;
  private lastReactorNum = -1;
  private lastUltLabel = '';
  private lastUltPct = '';
  private lastArmorOffset = '';
  private lastReactorOffset = '';
  private lastUltOffset = '';
  private lastBannerText = '';
  private lastGameOverSignature = '';

  constructor(handlers: HudHandlers) {
    this.playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onPlay();
    });
    this.restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onRestart();
    });
    this.resumeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onResume();
    });
    this.pauseRestartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onRestart();
    });
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onToggleMute();
    });

    const emitSettings = (): void => {
      const settings = this.readSettings();
      this.renderSettingReadouts(settings);
      handlers.onSettingsChange(settings);
    };

    this.masterVolInput.addEventListener('input', emitSettings);
    this.sfxVolInput.addEventListener('input', emitSettings);
    this.mouseSensInput.addEventListener('input', emitSettings);
    this.invertYInput.addEventListener('change', emitSettings);
    this.graphicsSelect.addEventListener('change', emitSettings);
  }

  public syncSettings(settings: GameSettings): void {
    this.masterVolInput.value = String(Math.round(settings.masterVolume * 100));
    this.sfxVolInput.value = String(Math.round(settings.sfxVolume * 100));
    this.mouseSensInput.value = String(settings.mouseSensitivity);
    this.invertYInput.checked = settings.invertY;
    this.graphicsSelect.value = settings.graphicsQuality;
    this.renderSettingReadouts(settings);
  }

  public showFatalError(message: string): void {
    this.startOverlay.classList.add('hidden');
    this.hudEl.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.gameOverOverlay.classList.add('hidden');
    this.webglErrorMsg.textContent = message;
    this.webglErrorOverlay.classList.remove('hidden');
    document.body.style.cursor = 'default';
  }

  public hideFatalError(): void {
    this.webglErrorOverlay.classList.add('hidden');
    this.lastPhase = '';
  }

  public update(s: HudState): void {
    const showHud = s.phase === 'playing' || s.phase === 'paused';
    if (this.lastPhase !== s.phase) {
      this.lastPhase = s.phase;
      this.hudEl.classList.toggle('hidden', !showHud);
      this.hudEl.classList.toggle('dimmed', s.phase === 'paused');
      this.startOverlay.classList.toggle('hidden', s.phase !== 'start');
      this.pauseOverlay.classList.toggle('hidden', s.phase !== 'paused');
      this.gameOverOverlay.classList.toggle('hidden', s.phase !== 'gameover');
      document.body.style.cursor = s.phase === 'playing' ? 'none' : 'default';
    }

    this.damageVignette.style.opacity = s.damageFlash.toFixed(2);
    const isPlaying = s.phase === 'playing';
    this.speedLinesEl.classList.toggle('boost', isPlaying && s.afterburnerActive);
    this.speedLinesEl.classList.toggle('unibeam', isPlaying && s.unibeamActive);
    if (this.lastMuted !== s.muted) {
      this.lastMuted = s.muted;
      this.muteIcon.textContent = s.muted ? 'OFF' : 'SND';
      this.muteBtn.setAttribute('aria-pressed', String(s.muted));
    }

    if (s.phase === 'gameover') {
      const sig = `${Math.floor(s.score)}-${s.wave}-${s.kills}-${s.accuracyPct}-${s.lowPasses}-${s.pilotGrade}`;
      if (this.lastGameOverSignature !== sig) {
        this.lastGameOverSignature = sig;
        this.goScoreEl.textContent = Math.floor(s.score).toLocaleString();
        this.goBestEl.textContent = Math.floor(s.bestScore).toLocaleString();
        this.goWaveEl.textContent = String(s.wave);
        this.goKillsEl.textContent = String(s.kills);
        this.goComboEl.textContent = `x${s.maxCombo}`;
        this.goAccEl.textContent = s.accuracyPct < 0 ? '—' : `${s.accuracyPct}%`;
        this.goLowPassEl.textContent = String(s.lowPasses);
        this.goGradeEl.textContent = s.pilotGrade;
        this.renderLeaderboard(s.leaderboard);
      }
      return;
    }

    if (!showHud) return;

    this.hudEl.classList.toggle('low-hull', s.lowHullWarning);

    if (s.suitTier !== this.lastSuitTier) {
      this.lastSuitTier = s.suitTier;
      this.tierBadgeEl.textContent = s.suitTierLabel;
      this.tierBadgeEl.className = `tier-badge tier-${s.suitTier}`;
    }

    const scoreStr = String(Math.floor(s.score)).padStart(6, '0');
    if (scoreStr !== this.lastScoreStr) {
      this.lastScoreStr = scoreStr;
      this.scoreEl.textContent = scoreStr;
    }

    const waveStr = `WAVE ${String(s.wave).padStart(2, '0')}`;
    if (waveStr !== this.lastWaveStr) {
      this.lastWaveStr = waveStr;
      this.waveEl.textContent = waveStr;
    }

    const comboStr = `x${s.combo}`;
    if (comboStr !== this.lastComboStr) {
      this.lastComboStr = comboStr;
      this.comboEl.textContent = comboStr;
    }
    this.comboBarEl.style.width = `${Math.max(0, Math.min(100, s.comboTimer * 100)).toFixed(1)}%`;

    const speedStr = String(Math.round(s.speedKmh));
    if (speedStr !== this.lastSpeedStr) {
      this.lastSpeedStr = speedStr;
      this.speedEl.textContent = speedStr;
    }

    const altStr = String(Math.round(s.altitudeM));
    if (altStr !== this.lastAltStr) {
      this.lastAltStr = altStr;
      this.altEl.textContent = altStr;
    }

    const armorPct = Math.max(0, Math.min(100, s.armor));
    const armorRound = Math.round(armorPct);
    if (armorRound !== this.lastArmorNum) {
      this.lastArmorNum = armorRound;
      this.armorNumEl.textContent = String(armorRound);
    }
    const armorOffset = (ARC_LEN * (1 - armorPct / 100)).toFixed(1);
    if (armorOffset !== this.lastArmorOffset) {
      this.lastArmorOffset = armorOffset;
      this.armorArc.setAttribute('stroke-dashoffset', armorOffset);
    }
    this.armorArc.classList.toggle('low', armorPct < 30);
    this.armorArc.classList.toggle('warn', armorPct >= 30 && armorPct < 55);

    const reactorPct = Math.max(0, Math.min(100, s.reactor));
    const reactorRound = Math.round(reactorPct);
    if (reactorRound !== this.lastReactorNum) {
      this.lastReactorNum = reactorRound;
      this.reactorNumEl.textContent = String(reactorRound);
    }
    const reactorOffset = (ARC_LEN * (1 - reactorPct / 100)).toFixed(1);
    if (reactorOffset !== this.lastReactorOffset) {
      this.lastReactorOffset = reactorOffset;
      this.reactorArc.setAttribute('stroke-dashoffset', reactorOffset);
    }
    this.reactorArc.classList.toggle('warn', s.overheated || reactorPct < 20);

    this.machBadge.classList.toggle('active', s.afterburnerActive);
    this.overheatBadge.classList.toggle('active', s.overheated && !s.afterburnerActive);
    this.rollPipEl.classList.toggle('ready', s.rollReady);

    const ultPct = Math.max(0, Math.min(100, s.ultCharge));
    const ultReady = ultPct >= 100;
    this.ultWidget.classList.toggle('ready', ultReady || s.ultActive);
    const ultOffset = (ULT_ARC_LEN * (1 - ultPct / 100)).toFixed(1);
    if (ultOffset !== this.lastUltOffset) {
      this.lastUltOffset = ultOffset;
      this.ultArc.setAttribute('stroke-dashoffset', ultOffset);
    }

    const nextUltLabel = s.ultActive ? s.ultName : ultReady ? `[Q] ${s.ultName}` : s.ultName;
    const nextUltPct = s.ultActive ? 'ACTIVE' : ultReady ? 'READY' : `${Math.floor(ultPct)}%`;
    if (nextUltLabel !== this.lastUltLabel) {
      this.lastUltLabel = nextUltLabel;
      this.ultLabelEl.textContent = nextUltLabel;
    }
    if (nextUltPct !== this.lastUltPct) {
      this.lastUltPct = nextUltPct;
      this.ultPctEl.textContent = nextUltPct;
    }

    this.bossHudEl.classList.toggle('active', s.bossActive);
    if (s.bossActive) {
      this.bossBarFill.style.width = `${Math.max(0, Math.min(100, s.bossHpRatio * 100)).toFixed(1)}%`;
      for (let i = 0; i < this.bossPips.length; i++) {
        this.bossPips[i].classList.toggle('alive', i < s.bossTurbinesAlive);
      }
    }

    if (s.bannerAlpha > 0.02) {
      if (s.bannerText !== this.lastBannerText) {
        this.lastBannerText = s.bannerText;
        this.bannerEl.textContent = s.bannerText;
      }
      this.bannerEl.style.opacity = s.bannerAlpha.toFixed(2);
    } else {
      this.bannerEl.style.opacity = '0';
    }

    // Directional incoming threat chevrons
    this.threatLeftEl.style.opacity = s.threatLeft.toFixed(2);
    this.threatRightEl.style.opacity = s.threatRight.toFixed(2);
    this.threatTopEl.style.opacity = s.threatTop.toFixed(2);
    this.threatBottomEl.style.opacity = s.threatBottom.toFixed(2);

    // GPU-composited translate3d reticle & lock brackets (zero layout thrash)
    this.reticleEl.style.transform = `translate3d(${s.reticleX.toFixed(1)}px, ${s.reticleY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    this.reticleEl.classList.toggle('scanning', s.missileScanning);
    this.reticleEl.classList.toggle('target-hover', s.reticleHover && !s.missileScanning);
    this.hitMarkerEl.style.opacity = s.hitMarker.toFixed(2);

    this.lockBracketEl.classList.toggle('active', s.lockedTarget && !s.missileScanning);
    if (s.lockedTarget) {
      this.lockBracketEl.style.transform = `translate3d(${s.lockX.toFixed(1)}px, ${s.lockY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }

    for (let i = 0; i < this.missileDiamonds.length; i++) {
      const mLock = s.missileLocks[i];
      const el = this.missileDiamonds[i];
      if (mLock && mLock.active) {
        el.classList.add('active');
        el.style.transform = `translate3d(${mLock.x.toFixed(1)}px, ${mLock.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(45deg)`;
      } else {
        el.classList.remove('active');
      }
    }
  }

  private renderLeaderboard(entries: LeaderboardEntry[]): void {
    this.goLeaderboardEl.replaceChildren();
    if (entries.length === 0) return;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const row = document.createElement('div');
      row.className = 'lb-row';
      row.innerHTML = `<span>#${i + 1}</span><span>${Math.floor(e.score).toLocaleString()}</span><span>W${String(e.wave).padStart(2, '0')}</span><span class="lb-grade">${e.grade}</span>`;
      this.goLeaderboardEl.appendChild(row);
    }
  }

  private readSettings(): GameSettings {
    const q = this.graphicsSelect.value;
    const graphicsQuality: GraphicsQuality = q === 'low' || q === 'medium' || q === 'high' ? q : 'high';
    return {
      masterVolume: Number(this.masterVolInput.value) / 100,
      sfxVolume: Number(this.sfxVolInput.value) / 100,
      mouseSensitivity: Number(this.mouseSensInput.value),
      invertY: this.invertYInput.checked,
      graphicsQuality,
    };
  }

  private renderSettingReadouts(settings: GameSettings): void {
    this.masterVolVal.textContent = `${Math.round(settings.masterVolume * 100)}%`;
    this.sfxVolVal.textContent = `${Math.round(settings.sfxVolume * 100)}%`;
    this.mouseSensVal.textContent = `${settings.mouseSensitivity.toFixed(2)}x`;
  }
}
