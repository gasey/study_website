BEGIN;

-- 1. Word-first lexeme identity (VOCABULARY-V2 §2.1): (language, word_key, sense_ordinal)
CREATE TABLE IF NOT EXISTS vocab_lexemes (
  id text PRIMARY KEY,
  language text NOT NULL DEFAULT 'english' CHECK (language IN ('english', 'mizo-english')),
  word_key text NOT NULL CHECK (btrim(word_key) <> ''),
  sense_ordinal integer NOT NULL DEFAULT 1 CHECK (sense_ordinal >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (language, word_key, sense_ordinal)
);

ALTER TABLE vocab_cards
  ADD COLUMN IF NOT EXISTS lexeme_id text REFERENCES vocab_lexemes(id);

-- Backfill any pre-existing vocab_cards safely before re-arming immutability.
DROP TRIGGER IF EXISTS immutable_vocab_cards ON vocab_cards;
DO $$
DECLARE r record; lid text; wkey text; lang text; sense integer;
BEGIN
  FOR r IN
    SELECT c.id AS card_id,
           COALESCE(vcr.payload->>'language', 'english') AS language,
           lower(normalize(regexp_replace(btrim(COALESCE(vcr.payload->>'word', '')), '\s+', ' ', 'g'), NFKC)) AS wkey,
           GREATEST(1, COALESCE(NULLIF(vcr.payload->>'sense_ordinal', '')::int, 1)) AS sense
      FROM vocab_cards c
      JOIN LATERAL (
        SELECT payload FROM vocab_card_revisions x WHERE x.card_id = c.id ORDER BY x.revision DESC LIMIT 1
      ) vcr ON true
     WHERE c.lexeme_id IS NULL
  LOOP
    IF r.wkey <> '' THEN
      lid := 'vlx_' || encode(sha256(convert_to(r.language || chr(31) || r.wkey || chr(31) || r.sense::text, 'UTF8')), 'hex');
      INSERT INTO vocab_lexemes(id, language, word_key, sense_ordinal)
      VALUES (lid, r.language, r.wkey, r.sense)
      ON CONFLICT (language, word_key, sense_ordinal) DO UPDATE SET word_key = EXCLUDED.word_key
      RETURNING id INTO lid;
      UPDATE vocab_cards SET lexeme_id = lid WHERE id = r.card_id;
    END IF;
  END LOOP;
END $$;
CREATE TRIGGER immutable_vocab_cards BEFORE UPDATE OR DELETE ON vocab_cards FOR EACH ROW EXECUTE FUNCTION review_immutable();
DROP TRIGGER IF EXISTS immutable_vocab_lexemes ON vocab_lexemes;
CREATE TRIGGER immutable_vocab_lexemes BEFORE UPDATE OR DELETE ON vocab_lexemes FOR EACH ROW EXECUTE FUNCTION review_immutable();

CREATE INDEX IF NOT EXISTS vocab_cards_lexeme_idx ON vocab_cards(lexeme_id);

-- Update publication projection to bind every published card to its lexeme_id.
CREATE OR REPLACE FUNCTION capture_vocab_publication(mid text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE pub record; block record; cid text; lid text; lang text; wkey text; sense integer;
BEGIN
  SELECT m.id, m.published_revision, r.payload INTO pub
    FROM materials m
    JOIN material_revisions r ON r.material_id = m.id AND r.revision = m.published_revision
   WHERE m.id = mid AND m.status = 'published' AND r.payload->>'kind' = 'vocabulary-deck';
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO vocab_decks(id) VALUES (pub.id) ON CONFLICT DO NOTHING;

  FOR block IN
    SELECT value AS payload, ordinality::int - 1 AS position
      FROM jsonb_array_elements(pub.payload->'blocks') WITH ORDINALITY
     WHERE value->>'type' = 'vocabulary'
  LOOP
    lang := COALESCE(block.payload->'vocabulary'->>'language', 'english');
    wkey := lower(normalize(regexp_replace(btrim(COALESCE(block.payload->'vocabulary'->>'word', '')), '\s+', ' ', 'g'), NFKC));
    sense := GREATEST(1, COALESCE(NULLIF(block.payload->'vocabulary'->>'sense_ordinal', '')::int, 1));
    lid := 'vlx_' || encode(sha256(convert_to(lang || chr(31) || wkey || chr(31) || sense::text, 'UTF8')), 'hex');

    INSERT INTO vocab_lexemes(id, language, word_key, sense_ordinal)
    VALUES (lid, lang, wkey, sense)
    ON CONFLICT (language, word_key, sense_ordinal) DO NOTHING;
    SELECT x.id INTO lid FROM vocab_lexemes x WHERE x.language = lang AND x.word_key = wkey AND x.sense_ordinal = sense;

    cid := 'vc_' || encode(sha256(convert_to(pub.id || chr(31) || (block.payload->>'id') || chr(31) || lang || chr(31) || wkey, 'UTF8')), 'hex');
    INSERT INTO vocab_cards(id, deck_id, block_id, lexeme_id)
    VALUES (cid, pub.id, block.payload->>'id', lid)
    ON CONFLICT DO NOTHING;

    INSERT INTO vocab_card_revisions(card_id, deck_id, revision, payload, content_hash)
    VALUES (cid, pub.id, pub.published_revision, block.payload->'vocabulary', encode(sha256(convert_to((block.payload->'vocabulary')::text, 'UTF8')), 'hex'))
    ON CONFLICT DO NOTHING;

    INSERT INTO vocab_deck_items(deck_id, revision, position, card_id)
    VALUES (pub.id, pub.published_revision, block.position, cid)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

-- Append lexeme_id and deck-aware daily_new_target while keeping all existing columns intact.
CREATE OR REPLACE VIEW v_curated_vocabulary AS
 SELECT c.id, c.deck_id, c.block_id, r.revision, r.payload, r.content_hash, i.position, m.author_id,
        d.payload->>'title' AS deck_title, d.payload->>'access' AS access,
        d.payload->>'collection_id' AS collection_id, d.payload->>'subject_id' AS subject_id, exam.exam_scope_id,
        c.lexeme_id,
        GREATEST(1, LEAST(50, COALESCE(NULLIF(d.payload->>'daily_new_target', '')::int, 5))) AS daily_new_target
   FROM vocab_cards c
   JOIN vocab_card_revisions r ON r.card_id = c.id
   JOIN materials m ON m.id = c.deck_id AND m.status = 'published' AND m.published_revision = r.revision
   JOIN material_revisions d ON d.material_id = m.id AND d.revision = m.published_revision AND d.payload->>'kind' = 'vocabulary-deck'
   JOIN vocab_deck_items i ON i.deck_id = c.deck_id AND i.revision = r.revision AND i.card_id = c.id
   JOIN collections exam ON exam.id = d.payload->>'collection_id' AND exam.kind = 'exam' AND exam.visibility = 'public'
   JOIN review_taxonomy subject ON subject.id = d.payload->>'subject_id' AND subject.level = 'subject' AND subject.active
  WHERE d.payload->>'access' IN ('free', 'pro');

-- 2. Shared per-user lexeme SRS ladder across decks (VOCABULARY-V2 §2.1)
CREATE TABLE IF NOT EXISTS user_vocab_lexeme_state (
  user_id text NOT NULL REFERENCES users(id),
  lexeme_id text NOT NULL REFERENCES vocab_lexemes(id),
  box integer NOT NULL DEFAULT 1 CHECK (box BETWEEN 1 AND 6),
  due_on date,
  last_result boolean NOT NULL DEFAULT false,
  seen integer NOT NULL DEFAULT 0 CHECK (seen >= 0),
  correct integer NOT NULL DEFAULT 0 CHECK (correct >= 0),
  lapses integer NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  first_review_at timestamptz,
  last_review_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, lexeme_id)
);

-- 3. Persistent Database Dictionary Store (Free Dictionary API + Wiktionary + Datamuse)
CREATE TABLE IF NOT EXISTS vocab_dictionary_entries (
  word_key text PRIMARY KEY CHECK (btrim(word_key) <> ''),
  headword text NOT NULL,
  phonetic text,
  audio_url text,
  part_of_speech text,
  definitions jsonb NOT NULL DEFAULT '[]'::jsonb,
  examples jsonb NOT NULL DEFAULT '[]'::jsonb,
  synonyms jsonb NOT NULL DEFAULT '[]'::jsonb,
  antonyms jsonb NOT NULL DEFAULT '[]'::jsonb,
  related_words jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_apis text[] NOT NULL DEFAULT '{}'::text[],
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'not_found', 'error')),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Idempotent MCQ -> Draft Extraction Provenance Ledger (VOCABULARY-V2 §3.7 & §5)
CREATE TABLE IF NOT EXISTS vocab_extraction_ledger (
  canonical_id text PRIMARY KEY REFERENCES canonical_questions(id),
  appearance_id text,
  subtopic text NOT NULL,
  recipe text NOT NULL,
  answer_source text NOT NULL,
  ruleset_version text NOT NULL,
  word_key text NOT NULL,
  draft_material_id text REFERENCES materials(id),
  block_id text NOT NULL,
  extracted_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  needs_editor_fields text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vocab_extraction_ledger_word_idx ON vocab_extraction_ledger(word_key);
CREATE INDEX IF NOT EXISTS vocab_extraction_ledger_draft_idx ON vocab_extraction_ledger(draft_material_id);

GRANT SELECT ON v_curated_vocabulary TO mpsc;
GRANT SELECT, INSERT ON vocab_lexemes TO mpsc;
GRANT SELECT, INSERT, UPDATE ON user_vocab_lexeme_state, vocab_dictionary_entries, vocab_extraction_ledger TO mpsc;

COMMIT;
