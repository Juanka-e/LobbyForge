'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { setVoiceTestState } from '@/lib/voice-test-events';
import type { VoiceVideoPreferences } from '@/lib/voice-video-preferences';

/**
 * The microphone, speaker and camera tests of Settings → Voice & Video.
 * Devices are held only while a test runs and let go when the page closes.
 */
export interface MediaTests {
  micTesting: boolean;
  /** 0–100 while the microphone test runs. */
  micLevel: number;
  cameraOn: boolean;
  previewRef: React.RefObject<HTMLVideoElement | null>;
  toggleMic: (prefs: VoiceVideoPreferences) => Promise<void>;
  playSpeakers: (prefs: VoiceVideoPreferences) => Promise<void>;
  startCamera: (prefs: VoiceVideoPreferences) => Promise<void>;
  stopCamera: () => void;
}

type WithSink = HTMLAudioElement & { setSinkId?: (sinkId: string) => Promise<void> };

const exactDevice = (deviceId: string) => (deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined);

async function routeTo(audio: WithSink, deviceId: string): Promise<void> {
  if (typeof audio.setSinkId === 'function' && deviceId !== 'default') await audio.setSinkId(deviceId);
}

/** The functions throw what the browser threw (permission refused, device gone); the page says so. */
export function useMediaTests(): MediaTests {
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const cameraStream = useRef<MediaStream | null>(null);
  const stopMic = useRef<(() => void) | null>(null);
  /** The page closed while the browser was still asking: what it then hands over is let go. */
  const closed = useRef(false);

  const stopCamera = useCallback(() => {
    cameraStream.current?.getTracks().forEach((track) => track.stop());
    cameraStream.current = null;
    if (previewRef.current) previewRef.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const startCamera = useCallback(
    async (prefs: VoiceVideoPreferences) => {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: exactDevice(prefs.cameraDeviceId) },
        audio: false,
      });
      if (closed.current) return stream.getTracks().forEach((track) => track.stop());
      cameraStream.current = stream;
      if (previewRef.current) {
        previewRef.current.srcObject = stream;
        await previewRef.current.play().catch(() => {});
      }
      setCameraOn(true);
    },
    [stopCamera]
  );

  const toggleMic = useCallback(async (prefs: VoiceVideoPreferences) => {
    if (stopMic.current) {
      stopMic.current();
      return;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: exactDevice(prefs.inputDeviceId),
        echoCancellation: prefs.echoCancellation,
        noiseSuppression: prefs.noiseSuppression,
        autoGainControl: prefs.automaticGainControl,
      },
      video: false,
    });
    if (closed.current) return stream.getTracks().forEach((track) => track.stop());
    setVoiceTestState('microphone', true);
    const monitor: WithSink = new Audio();
    const context = new AudioContext();
    let frame = 0;
    stopMic.current = () => {
      stopMic.current = null;
      cancelAnimationFrame(frame);
      void context.close();
      monitor.pause();
      monitor.srcObject = null;
      stream.getTracks().forEach((track) => track.stop());
      setVoiceTestState('microphone', false);
      setMicTesting(false);
      setMicLevel(0);
    };
    try {
      monitor.srcObject = stream;
      monitor.volume = Math.max(0.05, Math.min(0.5, prefs.outputVolume / 200));
      await routeTo(monitor, prefs.outputDeviceId);
      await monitor.play().catch(() => {});
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(samples);
        const average = samples.reduce((sum, value) => sum + value, 0) / samples.length;
        setMicLevel(Math.min(100, Math.round((average / 128) * 100)));
        frame = requestAnimationFrame(tick);
      };
      tick();
      setMicTesting(true);
    } catch (error) {
      stopMic.current?.();
      throw error;
    }
  }, []);

  const playSpeakers = useCallback(async (prefs: VoiceVideoPreferences) => {
    setVoiceTestState('output', true);
    const context = new AudioContext();
    const finish = () => {
      void context.close();
      setVoiceTestState('output', false);
    };
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const destination = context.createMediaStreamDestination();
      oscillator.frequency.value = 660;
      gain.gain.value = Math.max(0.02, prefs.outputVolume / 100) * 0.08;
      oscillator.connect(gain).connect(destination);
      const audio: WithSink = new Audio();
      audio.srcObject = destination.stream;
      await routeTo(audio, prefs.outputDeviceId);
      oscillator.start();
      await audio.play();
      window.setTimeout(() => {
        oscillator.stop();
        audio.srcObject = null;
        finish();
      }, 450);
    } catch (error) {
      finish();
      throw error;
    }
  }, []);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      stopMic.current?.();
      cameraStream.current?.getTracks().forEach((track) => track.stop());
      cameraStream.current = null;
    };
  }, []);

  return { micTesting, micLevel, cameraOn, previewRef, toggleMic, playSpeakers, startCamera, stopCamera };
}
