import { Audio } from "expo-av";
import { Vibration } from "react-native";

let sound: Audio.Sound | null = null;
let shouldPlay = false;
let playback = Promise.resolve();

const syncPlayback = (play: boolean) => {
  shouldPlay = play;
  if (!play) Vibration.cancel();
  playback = playback.then(async () => {
    if (!shouldPlay) {
      const previous = sound;
      sound = null;
      await previous?.unloadAsync();
      return;
    }
    if (sound) return;
    const { sound: next } = await Audio.Sound.createAsync(
      require("../../assets/sounds/booking_alert.wav"),
      { isLooping: true }
    );
    if (!shouldPlay) {
      await next.unloadAsync();
      return;
    }
    try {
      await next.playAsync();
      sound = next;
      if (shouldPlay) Vibration.vibrate([500, 500], true);
    } catch {
      await next.unloadAsync();
    }
  }).catch(() => {});
  return playback;
};

export const playBookingSound = () => syncPlayback(true);
export const stopBookingSound = () => syncPlayback(false);
