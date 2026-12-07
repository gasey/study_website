import { deviceId } from "./device";
import { reviewSession } from "./review";
import { scopedApiPath } from "./examScope";
export interface VocabularyOverview {
  eligible: number;
  started: number;
  due: number;
  retaining: number;
  graded: number;
  correct: number;
  next_due: string | null;
  new_daily_target: number;
}
export interface VocabularyDecks {
  curated_items?:CuratedDeck[];curated_known_total?:number;curated_practice_enabled?:boolean;
  items: {id:string;label:string;source:'bank';eligible:number;started:number;attempted:number;correct_latest:number;due:number;state:string;rusty:boolean;last_activity:string|null}[];
  basis:string;
  curated_available:boolean;
  curated_message:string;
}
export interface VocabularyCard {
  id: string;
  question_id: string;
  exam_scope: string;
  expires_at: string;
  started?: boolean;
  stage: number;
  seen: number;
  question: {
    question: string;
    question_markup: string | null;
    direction: string | null;
    passage: string | null;
    options: string[];
    options_markup: (string | null)[] | null;
    figure_image_url: string | null;
    source_pdf_url: string | null;
    page: number | null;
    answer_source: string;
  };
}
export interface VocabularyResult {
  correct: boolean | null;
  outcome: "correct" | "wrong" | "reveal" | "defer";
  answer_text: string | null;
  explanation: string | null;
  next_due: string | null;
  graduated?: boolean;
  stage: number;
  message: string;
}
export async function vocabularyRequest<T>(
  path: string,
  user: string,
  body?: unknown,
): Promise<T> {
  const session = await reviewSession();
  if (session.user_id !== user)
    throw new Error("Your account changed. Reload before continuing.");
  const r = await fetch("/api" + scopedApiPath("/vocabulary" + path), {
    method: body === undefined ? "GET" : "POST",
    credentials: "include",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      "x-device-id": deviceId(),
      "x-vocabulary-user": user,
      ...(body === undefined ? {} : { "x-review-csrf": session.csrf }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(
      typeof e.detail === "string"
        ? e.detail
        : "The review could not be saved. Please retry.",
    );
  }
  return r.json();
}

export type CuratedMode='recognition'|'cloze'|'mizo-to-english'|'english-to-mizo'
export interface DictionaryDefinition {
  part_of_speech: string
  definition: string
  example?: string | null
}
export interface DictionaryEntry {
  word_key: string
  headword: string
  phonetic?: string | null
  audio_url?: string | null
  part_of_speech?: string | null
  definitions: DictionaryDefinition[]
  examples: string[]
  synonyms: string[]
  antonyms: string[]
  related_words: string[]
  source_apis: string[]
}
export interface TrialCard {
  id: string
  deck_id: string
  deck_title: string
  collection_id?: string | null
  word: string
  meaning: string
  usage: string
  prompt: string
  options: string[]
  answer_index: number
  cloze_prompt: string
  cloze_options: string[]
  cloze_answer_index: number
  source_note: string
  dictionary?: DictionaryEntry | null
}
export interface TrialResponse {
  limit: number
  items: TrialCard[]
  decks: { deck_id: string; label: string; collection_id: string | null; words: number }[]
  policy: string
  notice: string
}
export async function fetchVocabularyTrial(): Promise<TrialResponse> {
  const r = await fetch('/api' + scopedApiPath('/vocabulary/trial'), { cache: 'no-store' })
  if (!r.ok) throw new Error('Trial sample could not load.')
  return r.json()
}
export async function fetchDictionaryEntry(word: string): Promise<DictionaryEntry | null> {
  const trimmed = word.trim()
  if (!trimmed) return null
  const r = await fetch('/api/vocabulary/dictionary/' + encodeURIComponent(trimmed))
  if (!r.ok) return null
  const data = (await r.json()) as { entry?: DictionaryEntry | null }
  return data.entry || null
}
export interface CuratedDeck{id:string;label:string;source:'curated';eligible_cards:number;eligible_words:number;started:number;due:number;attempted:number;correct_latest:number;known:number;state:string;rusty:boolean;last_activity:string|null;modes:CuratedMode[];daily_new_target?:number;collection_id?:string|null;url:string}
export interface CuratedCard{id:string;card_id:string;deck_id:string;deck_title:string;mode:CuratedMode;prompt:string;options:string[];expires_at:string;stage:number;seen:number;source:'reviewed-editorial'}
export interface CuratedResult{answer_index?:number|null;correct:boolean|null;outcome:string;answer_text:string|null;card:import('./materials').CuratedWordCard|null;dictionary?:DictionaryEntry|null;next_due:string|null;graduated:boolean;stage:number;source:'reviewed-editorial';xp:0;points:0}
