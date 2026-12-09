BEGIN;
-- Community v3 (design_handoff_finna_redesign → Finna Community), owner-approved
-- on 10 December 2026 ("build community", full design + backend).
-- Room and study-group posts reuse the existing questionless `study` post kind,
-- so votes, replies, reports, withdrawal and moderation keep one lifecycle.
-- A room is an exam collection; joining a room is saving that exam
-- (user_exam_bookmarks), so rooms need no table of their own.

CREATE TABLE study_groups(
  id bigserial PRIMARY KEY,
  name text NOT NULL CHECK(char_length(name) BETWEEN 3 AND 60),
  exam_id text REFERENCES collections(id),
  weekly_goal integer NOT NULL DEFAULT 300 CHECK(weekly_goal BETWEEN 10 AND 5000),
  next_session text CHECK(next_session IS NULL OR char_length(next_session) BETWEEN 3 AND 140),
  invite_code text NOT NULL UNIQUE CHECK(invite_code ~ '^[A-Z2-9]{8}$'),
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE TABLE study_group_members(
  group_id bigint NOT NULL REFERENCES study_groups(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL DEFAULT 'member' CHECK(role IN ('owner','member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(group_id,user_id)
);
CREATE INDEX study_group_members_by_user ON study_group_members(user_id);
CREATE UNIQUE INDEX study_group_one_owner ON study_group_members(group_id) WHERE role='owner';

ALTER TABLE posts ADD COLUMN room_id text REFERENCES collections(id);
ALTER TABLE posts ADD COLUMN group_id bigint REFERENCES study_groups(id);
ALTER TABLE posts ADD COLUMN intent text CHECK(intent IS NULL OR intent IN ('doubt','post'));
-- Only study posts carry a room, group or intent; a top-level room/group post
-- always says whether it is a doubt or a post.
ALTER TABLE posts ADD CONSTRAINT posts_room_group_kind CHECK(
  (room_id IS NULL AND group_id IS NULL AND intent IS NULL) OR kind='study');
ALTER TABLE posts ADD CONSTRAINT posts_room_intent CHECK(
  parent_id IS NOT NULL OR (room_id IS NULL AND group_id IS NULL) OR intent IS NOT NULL);
CREATE INDEX posts_room_threads ON posts(room_id,created_at DESC) WHERE parent_id IS NULL AND room_id IS NOT NULL;
CREATE INDEX posts_group_threads ON posts(group_id,created_at DESC) WHERE group_id IS NOT NULL;

-- Room, group and intent join the immutable anchors. Everything else is the
-- 0102 post-edit definition unchanged (recorded edits, accepted-reply lock).
CREATE OR REPLACE FUNCTION discussion_post_content_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(OLD.canonical_id,OLD.parent_id,OLD.kind,OLD.source_context,OLD.created_at,OLD.request_key,OLD.request_hash,OLD.topic_tag,OLD.material_id,OLD.room_id,OLD.group_id,OLD.intent)
 IS DISTINCT FROM ROW(NEW.canonical_id,NEW.parent_id,NEW.kind,NEW.source_context,NEW.created_at,NEW.request_key,NEW.request_hash,NEW.topic_tag,NEW.material_id,NEW.room_id,NEW.group_id,NEW.intent)
 THEN RAISE EXCEPTION 'discussion anchors are immutable'; END IF;
 IF OLD.edit_locked AND NOT NEW.edit_locked THEN RAISE EXCEPTION 'accepted reply content is permanently locked'; END IF;
 NEW.edit_locked:=OLD.edit_locked OR OLD.accepted OR NEW.accepted;
 IF ROW(OLD.body,OLD.source_links,OLD.content_version,OLD.edited_at)
 IS DISTINCT FROM ROW(NEW.body,NEW.source_links,NEW.content_version,NEW.edited_at) THEN
  IF OLD.edit_locked OR OLD.accepted OR NEW.accepted THEN RAISE EXCEPTION 'accepted reply content is permanently locked'; END IF;
  IF OLD.hidden OR OLD.before_fix OR NEW.hidden OR NEW.before_fix OR NOT NEW.needs_approval
   OR NEW.content_version<>OLD.content_version+1 OR NEW.edited_at IS DISTINCT FROM now()
   OR NOT EXISTS(SELECT 1 FROM post_revisions r WHERE r.post_id=OLD.id AND r.version=OLD.content_version
    AND r.body=OLD.body AND r.source_links=OLD.source_links)
   OR NOT EXISTS(SELECT 1 FROM post_revisions r WHERE r.post_id=NEW.id AND r.version=NEW.content_version
    AND r.body=NEW.body AND r.source_links=NEW.source_links AND r.created_at=NEW.edited_at AND r.actor_id=OLD.author_id)
  THEN RAISE EXCEPTION 'discussion content is immutable outside a recorded edit'; END IF;
 END IF;
 RETURN NEW;
END $$;

GRANT SELECT,INSERT,UPDATE,DELETE ON study_groups,study_group_members TO mpsc;
GRANT USAGE,SELECT ON SEQUENCE study_groups_id_seq TO mpsc;
COMMIT;
