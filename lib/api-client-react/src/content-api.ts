/**
 * Hand-crafted API client for site content management.
 * Covers: royal_standard, journey_steps, event_cta, products_hero,
 *         and timeslot create/delete.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { requestUploadUrl } from "./generated/api";

// ─── Shared Types ────────────────────────────────────────────────────────────

export interface QualityCard {
  image: string;
  title: string;
  desc: string;
  detail: string;
}

export interface JourneyStep {
  image: string;
  title: string;
  desc: string;
  detail: string;
}

export interface EventCta {
  phone: string;
  backgroundImage: string;
}

export interface ProductsHero {
  backgroundImage: string;
}

export interface TimeslotInput {
  label: string;
  startHour: number;
  endHour: number;
  isActive: boolean;
  maxOrders: number;
}

// ─── Content fetch helpers ────────────────────────────────────────────────────

async function fetchContent<T>(key: string): Promise<T> {
  const res = await fetch(`/api/content/${key}`);
  if (!res.ok) throw new Error(`Failed to fetch content: ${key}`);
  const data = await res.json();
  return data.value as T;
}

async function putContent(key: string, value: unknown, token: string): Promise<void> {
  const res = await fetch(`/api/content/${key}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ value }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error || "Update failed");
  }
}

// ─── useGetContent ────────────────────────────────────────────────────────────

export function useGetContent<T>(
  key: string,
  options?: {
    staleTime?: number;
    refetchInterval?: number;
    refetchOnWindowFocus?: boolean;
  },
) {
  return useQuery<T>({
    queryKey: [`/api/content/${key}`],
    queryFn: () => fetchContent<T>(key),
    staleTime: options?.staleTime ?? 1000 * 60 * 5, // 5 min
    refetchInterval: options?.refetchInterval,
    refetchOnWindowFocus: options?.refetchOnWindowFocus,
  });
}

// ─── useUpdateContent ─────────────────────────────────────────────────────────

export function useUpdateContent<T>(key: string) {
  const qc = useQueryClient();
  return useMutation<void, Error, { value: T; token: string }>({
    mutationFn: ({ value, token }) => putContent(key, value, token),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [`/api/content/${key}`] });
    },
  });
}

// ─── uploadContentImage ───────────────────────────────────────────────────────

const imageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const audioMimeTypes = new Set(["audio/mpeg", "audio/ogg", "audio/wav", "audio/x-wav"]);

async function uploadAppMedia(file: File, token: string, maxSize: number): Promise<string> {
  if (!file.size || file.size > maxSize) throw new Error("File exceeds the allowed size.");
  if (!imageMimeTypes.has(file.type) && !audioMimeTypes.has(file.type)) {
    throw new Error("Choose a JPG, PNG, WebP, MP3, OGG, or WAV file.");
  }
  const { uploadURL, objectPath } = await requestUploadUrl({
    name: file.name,
    contentType: file.type,
    size: file.size,
  }, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const response = await fetch(uploadURL, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!response.ok) throw new Error("Upload to persistent storage failed.");
  if (!objectPath.startsWith("/objects/uploads/")) throw new Error("Storage returned an invalid media path.");
  return `/api/storage${objectPath}`;
}

/** Upload image bytes directly to persistent App Storage. */
export async function uploadAppImage(file: File, token: string): Promise<string> {
  if (!imageMimeTypes.has(file.type)) throw new Error("Choose a JPG, PNG, or WebP image.");
  return uploadAppMedia(file, token, 10 * 1024 * 1024);
}

/** Upload an audio file directly to persistent App Storage. */
export async function uploadAppAudio(file: File, token: string): Promise<string> {
  if (!audioMimeTypes.has(file.type)) throw new Error("Choose an MP3, OGG, or WAV audio file.");
  return uploadAppMedia(file, token, 5 * 1024 * 1024);
}

/** Compatibility helper for existing content-image callers. */
export async function uploadContentImage(
  _key: string,
  _index: number,
  file: File,
  token: string,
): Promise<string> {
  return uploadAppImage(file, token);
}

// ─── useCreateTimeslot ────────────────────────────────────────────────────────

async function createTimeslot(data: TimeslotInput, token: string) {
  const res = await fetch("/api/timeslots", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error || "Failed to create time slot");
  }
  return res.json();
}

export function useCreateTimeslot() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, { data: TimeslotInput; token: string }>({
    mutationFn: ({ data, token }) => createTimeslot(data, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/timeslots"] }),
  });
}

// ─── useDeleteTimeslot ────────────────────────────────────────────────────────

async function deleteTimeslot(id: number, token: string) {
  const res = await fetch(`/api/timeslots/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error || "Failed to delete time slot");
  }
}

export function useDeleteTimeslot() {
  const qc = useQueryClient();
  return useMutation<void, Error, { id: number; token: string }>({
    mutationFn: ({ id, token }) => deleteTimeslot(id, token),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["/api/timeslots"] }),
  });
}
