import { Platform, Vibration } from 'react-native';

/**
 * Joue un bip Web Audio sur navigateur (si disponible) sans dépendance native supplémentaire.
 */
function tryWebBeep(frequencies: number[], durationMs = 140) {
  if (Platform.OS !== 'web') return;
  try {
    const AudioCtx =
      (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    frequencies.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.16;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const start = ctx.currentTime + idx * ((durationMs + 50) / 1000);
      osc.start(start);
      osc.stop(start + durationMs / 1000);
    });
  } catch {
    // Ignorer si audio bloqué
  }
}

/**
 * Alerte sonore + vibration pour le chauffeur lorsqu'un client confirme une nouvelle commande/course.
 */
export function playNewMissionAlert(): void {
  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 350, 140, 350, 140, 500]);
    } else if (Platform.OS === 'ios') {
      Vibration.vibrate();
    }
    tryWebBeep([880, 1175, 1397], 150);
  } catch {
    // Ne jamais bloquer le flux UI
  }
}

/**
 * Alerte sonore + vibration pour le client lorsqu'un chauffeur accepte sa commande/course.
 */
export function playOrderAcceptedAlert(): void {
  try {
    if (Platform.OS === 'android') {
      Vibration.vibrate([0, 260, 120, 420]);
    } else if (Platform.OS === 'ios') {
      Vibration.vibrate();
    }
    tryWebBeep([659, 988], 160);
  } catch {
    // Ne jamais bloquer le flux UI
  }
}

/**
 * Petite vibration discrète lors d'une mise à jour de statut en direct.
 */
export function playStatusUpdateAlert(): void {
  try {
    if (Platform.OS !== 'web') {
      Vibration.vibrate(140);
    }
    tryWebBeep([784], 110);
  } catch {
    // Ne jamais bloquer le flux UI
  }
}
