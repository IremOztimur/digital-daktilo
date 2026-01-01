import { useCallback, useEffect, useRef } from 'react';

export type SoundType = 'classic' | 'deep' | 'sharp';

interface SoundProfile {
  oscFreq: number;
  oscDuration: number;
  noiseDuration: number; // in seconds
  gainValue: number;
}

const SOUND_PROFILES: Record<SoundType, SoundProfile> = {
  classic: {
    oscFreq: 300,
    oscDuration: 0.05,
    noiseDuration: 0.02,
    gainValue: 0.3
  },
  deep: {
    oscFreq: 150,
    oscDuration: 0.08,
    noiseDuration: 0.04,
    gainValue: 0.4
  },
  sharp: {
    oscFreq: 600,
    oscDuration: 0.03,
    noiseDuration: 0.01,
    gainValue: 0.2
  }
};

export const useTypewriterSound = (enabled: boolean = true, type: SoundType = 'classic') => {
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    // Initialize AudioContext
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      audioContextRef.current = new AudioContextClass();
    }
  }, []);

  const playClick = useCallback(() => {
    if (!enabled || !audioContextRef.current) return;
    
    // Resume context if suspended (browser policy)
    if (audioContextRef.current.state === 'suspended') {
      audioContextRef.current.resume().catch(() => {});
    }

    const ctx = audioContextRef.current;
    const profile = SOUND_PROFILES[type];
    
    // Create a short noise burst for the "mechanical" click
    // A mix of white noise and a low click
    const t = ctx.currentTime;
    
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.frequency.setValueAtTime(profile.oscFreq, t);
    osc.frequency.exponentialRampToValueAtTime(0.01, t + profile.oscDuration);
    
    gain.gain.setValueAtTime(profile.gainValue, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + profile.oscDuration);
    
    osc.connect(gain);
    gain.connect(ctx.destination);
    
    osc.start(t);
    osc.stop(t + profile.oscDuration);

    // Add some noise for texture
    const bufferSize = ctx.sampleRate * profile.noiseDuration; 
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.1, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.01, t + profile.noiseDuration);
    
    noise.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(t);

  }, [enabled, type]);

  return { playClick };
};
