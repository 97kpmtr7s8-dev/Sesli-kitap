export interface Chapter {
  id: string;
  title: string;
  paragraphs: string[];
}

export interface Book {
  id: string;
  title: string;
  author: string;
  year: string;
  category: string;
  description: string;
  coverImage?: string;
  coverAccent: string;
  chapters: Chapter[];
  isUserAdded?: boolean;
  sourceFileName?: string;
  addedAt: number;
}

export interface MarginNote {
  id: string;
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  excerpt: string;
  noteText: string;
  createdAt: number;
}

export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  wordIndex?: number;
  updatedAt: number;
}

export type VoiceId = "Kore" | "Charon" | "Zephyr" | "Fenrir" | "Puck";

export interface NarratorVoice {
  id: VoiceId;
  name: string;
  role: string;
  description: string;
}

export type ToneId = "literary" | "dramatic" | "bedtime" | "documentary";

export interface NarrationTone {
  id: ToneId;
  label: string;
  stylePrompt: string;
}

export type AudioEngine = "studio" | "browser";

export type ReadingTheme = "paper" | "sepia" | "night";

export type FontSizeOption = "sm" | "md" | "lg";

export type SleepTimerMode = "off" | "5" | "15" | "30" | "chapter";

export type AppView = "library" | "reader" | "notes";

export interface ProsodyAnalysis {
  emotionLabel: string;
  intensity: "hafif" | "dengeli" | "güçlü";
  pacingCue: string;
  punctuationCues: string[];
}

