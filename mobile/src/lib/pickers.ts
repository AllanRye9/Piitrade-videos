import * as ImagePicker from 'expo-image-picker';
import type { LocalFile } from '../api';

/** Formats a phone can read and cut on the device (AVI, WMV and FLV cannot be, so they are refused up front). */
const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', '3gp', 'mkv'];
const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp',
  avi: 'video/x-msvideo', mkv: 'video/x-matroska', wmv: 'video/x-ms-wmv', flv: 'video/x-flv',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', gif: 'image/gif',
};

function extOf(nameOrUri: string): string {
  const clean = nameOrUri.split('?')[0];
  const m = /\.([a-z0-9]{2,4})$/i.exec(clean);
  return m ? m[1].toLowerCase() : '';
}

export interface PickedVideo {
  file: LocalFile;
  /** Seconds, or null when the OS didn't report it. */
  duration: number | null;
  uri: string;
  /** File size and frame size when the OS reports them (used to decide whether to shrink before upload). */
  bytes?: number | null;
  width?: number | null;
  height?: number | null;
}

/** Opens the system gallery for a video. Returns null if cancelled. Throws a readable Error if blocked. */
export async function pickVideo(): Promise<PickedVideo | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false, quality: 1, videoMaxDuration: 0 });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const ext = extOf(a.fileName || '') || extOf(a.uri) || 'mp4';
  if (!VIDEO_EXT.includes(ext)) throw new Error('Unsupported video format. Please use MP4, MOV, M4V, 3GP, WebM or MKV.');
  return {
    file: { uri: a.uri, name: a.fileName && extOf(a.fileName) ? a.fileName : `video.${ext}`, type: a.mimeType || MIME_BY_EXT[ext] || 'video/mp4' },
    duration: a.duration != null ? a.duration / 1000 : null,
    uri: a.uri,
    bytes: a.fileSize ?? null,
    width: a.width ?? null,
    height: a.height ?? null,
  };
}

/**
 * Opens the camera to record a clip (capped at the platform limit). Returns null if cancelled or permission is
 * refused; throws a readable Error if the camera cannot be used.
 */
export async function recordVideo(maxSeconds: number): Promise<PickedVideo | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Camera access is off. Allow it in your phone settings to record a video.');
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['videos'], allowsEditing: false, videoMaxDuration: maxSeconds, quality: 1 });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const ext = extOf(a.fileName || '') || extOf(a.uri) || 'mp4';
  return {
    file: { uri: a.uri, name: a.fileName && extOf(a.fileName) ? a.fileName : `recording.${ext}`, type: a.mimeType || MIME_BY_EXT[ext] || 'video/mp4' },
    duration: a.duration != null ? a.duration / 1000 : null,
    uri: a.uri,
    bytes: a.fileSize ?? null,
    width: a.width ?? null,
    height: a.height ?? null,
  };
}

/** Opens the gallery for a (cropped, square) profile photo. Returns null if cancelled. */
export async function pickAvatar(): Promise<LocalFile | null> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.9,
    // iPhone photos are HEIC by default. "Compatible" makes iOS hand over a JPEG instead (the server
    // can also convert HEIC, but this avoids uploading a file other tools can't read).
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const ext = extOf(a.fileName || '') || extOf(a.uri) || 'jpg';
  // The OS sometimes reports no type or a generic one; fall back to the extension, then JPEG.
  const reported = a.mimeType && a.mimeType !== 'application/octet-stream' ? a.mimeType : '';
  return { uri: a.uri, name: `avatar.${ext}`, type: reported || MIME_BY_EXT[ext] || 'image/jpeg' };
}
