-- =============================================
-- GD MAP FORUM - Supabase Database Setup
-- Supabase SQL Editor에서 이 전체를 복사해서 실행하세요!
-- =============================================

-- ===== 1. TABLES =====

-- 주의: 기존 데이터를 유지하려면 DROP TABLE을 실행하지 마세요. (주석 처리 유지)
-- DROP TABLE IF EXISTS public.maps CASCADE;
-- DROP TABLE IF EXISTS public.users CASCADE;
-- DROP TABLE IF EXISTS public.settings CASCADE;

-- 유저 테이블
CREATE TABLE IF NOT EXISTS public.users (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  nickname text UNIQUE NOT NULL,
  password text NOT NULL,
  session_token text DEFAULT gen_random_uuid()::text,
  role text NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'user', 'admin', 'superadmin')),
  can_add boolean DEFAULT false,
  can_edit boolean DEFAULT false,
  can_delete boolean DEFAULT false,
  can_rank boolean DEFAULT false,
  bio text DEFAULT '',
  score integer DEFAULT 0 CHECK (score BETWEEN -1000 AND 1000),
  created_at timestamptz DEFAULT now()
);

-- 기존 유저 테이블에 새로운 컬럼이 없다면 추가합니다. (데이터 유지)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS can_edit boolean DEFAULT false;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS bio text DEFAULT '';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS score integer DEFAULT 0 CHECK (score BETWEEN -1000 AND 1000);

-- 맵 테이블
CREATE TABLE IF NOT EXISTS public.maps (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  rank integer NOT NULL,
  name text NOT NULL,
  creator text NOT NULL,
  verifier text NOT NULL,
  difficulty text NOT NULL DEFAULT 'Hard Demon',
  map_id text DEFAULT '',
  description text DEFAULT '',
  screenshot text DEFAULT '',
  video_type text DEFAULT 'youtube',
  video_url text DEFAULT '',
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  vote_count integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.maps ADD COLUMN IF NOT EXISTS vote_count integer DEFAULT 0;

-- 설정 테이블
CREATE TABLE IF NOT EXISTS public.settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

-- ===== 2. DEFAULT DATA =====
-- ⚠️ 'gdadmin2024'를 원하는 관리자 코드로 바꿔!
INSERT INTO public.settings (key, value) VALUES ('admin_code', '13600021') ON CONFLICT (key) DO NOTHING;

-- ===== 3. ROW LEVEL SECURITY =====
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

-- 맵: 누구나 읽기 가능
DROP POLICY IF EXISTS "Anyone can view maps" ON public.maps;
CREATE POLICY "Anyone can view maps" ON public.maps FOR SELECT USING (true);

-- ===== 4. REALTIME =====
DO $$ 
BEGIN 
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'maps'
  ) THEN 
    ALTER PUBLICATION supabase_realtime ADD TABLE public.maps;
  END IF; 
END $$;

-- ===== 5. HELPER FUNCTION =====

CREATE OR REPLACE FUNCTION public._verify_token(p_token text)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  found_user users;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN
    RAISE EXCEPTION 'NO_TOKEN';
  END IF;
  SELECT * INTO found_user FROM users WHERE session_token = p_token;
  IF found_user.id IS NULL THEN
    RAISE EXCEPTION 'INVALID_TOKEN';
  END IF;
  RETURN found_user;
END;
$$;

-- ===== 6. AUTH FUNCTIONS =====

-- 회원가입
CREATE OR REPLACE FUNCTION public.signup(p_nickname text, p_password text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_user users;
BEGIN
  IF p_nickname IS NULL OR length(trim(p_nickname)) < 2 THEN
    RAISE EXCEPTION 'NICKNAME_TOO_SHORT';
  END IF;
  IF p_password IS NULL OR length(p_password) < 4 THEN
    RAISE EXCEPTION 'PASSWORD_TOO_SHORT';
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE nickname = trim(p_nickname)) THEN
    RAISE EXCEPTION 'NICKNAME_EXISTS';
  END IF;

  INSERT INTO users (nickname, password, role)
  VALUES (trim(p_nickname), p_password, 'viewer')
  RETURNING * INTO new_user;

  RETURN json_build_object(
    'id', new_user.id, 'nickname', new_user.nickname, 'role', new_user.role,
    'can_add', new_user.can_add, 'can_edit', new_user.can_edit,
    'can_delete', new_user.can_delete, 'can_rank', new_user.can_rank,
    'bio', new_user.bio, 'score', new_user.score,
    'session_token', new_user.session_token
  );
END;
$$;

-- 로그인
CREATE OR REPLACE FUNCTION public.login(p_nickname text, p_password text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  found_user users;
  new_token text;
BEGIN
  SELECT * INTO found_user FROM users
  WHERE nickname = trim(p_nickname) AND password = p_password;
  IF found_user.id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CREDENTIALS';
  END IF;

  new_token := gen_random_uuid()::text;
  UPDATE users SET session_token = new_token WHERE id = found_user.id;

  RETURN json_build_object(
    'id', found_user.id, 'nickname', found_user.nickname, 'role', found_user.role,
    'can_add', found_user.can_add, 'can_edit', found_user.can_edit,
    'can_delete', found_user.can_delete, 'can_rank', found_user.can_rank,
    'bio', found_user.bio, 'score', found_user.score,
    'session_token', new_token
  );
END;
$$;

-- 내 정보 가져오기
CREATE OR REPLACE FUNCTION public.get_me(p_token text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  RETURN json_build_object(
    'id', me.id, 'nickname', me.nickname, 'role', me.role,
    'can_add', me.can_add, 'can_edit', me.can_edit,
    'can_delete', me.can_delete, 'can_rank', me.can_rank,
    'bio', me.bio, 'score', me.score
  );
END;
$$;

-- 관리자 코드로 관리자 승격
CREATE OR REPLACE FUNCTION public.activate_admin(p_token text, p_admin_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  stored_code text;
BEGIN
  me := _verify_token(p_token);
  SELECT value INTO stored_code FROM settings WHERE key = 'admin_code';
  IF stored_code IS NULL OR p_admin_code != stored_code THEN
    RAISE EXCEPTION 'INVALID_ADMIN_CODE';
  END IF;

  UPDATE users SET role = 'admin', can_add = true, can_edit = true, can_delete = true, can_rank = true
  WHERE id = me.id RETURNING * INTO me;

  RETURN json_build_object(
    'id', me.id, 'nickname', me.nickname, 'role', me.role,
    'can_add', me.can_add, 'can_edit', me.can_edit,
    'can_delete', me.can_delete, 'can_rank', me.can_rank,
    'bio', me.bio, 'score', me.score
  );
END;
$$;

-- ===== 7. ADMIN FUNCTIONS =====

-- 전체 유저 목록 (관리자 전용)
CREATE OR REPLACE FUNCTION public.get_all_users(p_token text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  result json;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT json_agg(json_build_object(
    'id', u.id, 'nickname', u.nickname, 'role', u.role,
    'can_add', u.can_add, 'can_edit', u.can_edit,
    'can_delete', u.can_delete, 'can_rank', u.can_rank,
    'bio', u.bio, 'score', u.score,
    'created_at', u.created_at
  ) ORDER BY u.created_at) INTO result FROM users u;

  RETURN COALESCE(result, '[]'::json);
END;
$$;

-- 유저 권한 수정 (관리자 전용)
CREATE OR REPLACE FUNCTION public.update_user_perms(
  p_token text, p_target_id uuid, p_role text,
  p_can_add boolean, p_can_edit boolean, p_can_delete boolean, p_can_rank boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  target_user users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF me.id = p_target_id THEN RAISE EXCEPTION 'CANNOT_MODIFY_SELF'; END IF;

  SELECT * INTO target_user FROM users WHERE id = p_target_id;
  IF me.role = 'admin' AND target_user.role IN ('admin', 'superadmin') THEN
    RAISE EXCEPTION 'CANNOT_MODIFY_ADMINS';
  END IF;

  UPDATE users SET role = p_role, can_add = p_can_add, can_edit = p_can_edit,
    can_delete = p_can_delete, can_rank = p_can_rank
  WHERE id = p_target_id;
  RETURN true;
END;
$$;

-- 유저 완전 삭제 (강퇴, 관리자 이상)
CREATE OR REPLACE FUNCTION public.delete_user(p_token text, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  target_user users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF me.id = p_target_id THEN RAISE EXCEPTION 'CANNOT_DELETE_SELF'; END IF;

  SELECT * INTO target_user FROM users WHERE id = p_target_id;
  IF me.role = 'admin' AND target_user.role IN ('admin', 'superadmin') THEN
    RAISE EXCEPTION 'CANNOT_DELETE_ADMINS';
  END IF;

  DELETE FROM users WHERE id = p_target_id;
  RETURN true;
END;
$$;

-- ===== 8. MAP FUNCTIONS =====

-- 맵 등록
CREATE OR REPLACE FUNCTION public.add_map(
  p_token text, p_name text, p_creator text, p_verifier text,
  p_difficulty text DEFAULT 'Hard Demon', p_map_id text DEFAULT '',
  p_description text DEFAULT '', p_screenshot text DEFAULT '',
  p_video_type text DEFAULT 'youtube', p_video_url text DEFAULT ''
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users; new_rank integer; result json;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') AND (me.role != 'user' OR NOT me.can_add) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT COALESCE(MAX(rank), 0) + 1 INTO new_rank FROM maps;

  INSERT INTO maps (rank, name, creator, verifier, difficulty, map_id, description, screenshot, video_type, video_url, added_by)
  VALUES (new_rank, p_name, p_creator, p_verifier, p_difficulty, p_map_id, p_description, p_screenshot, p_video_type, p_video_url, me.id)
  RETURNING row_to_json(maps.*) INTO result;

  RETURN result;
END;
$$;

-- 맵 삭제
CREATE OR REPLACE FUNCTION public.delete_map(p_token text, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users; deleted_rank integer;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') AND (me.role != 'user' OR NOT me.can_delete) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT rank INTO deleted_rank FROM maps WHERE id = p_target_id;
  IF deleted_rank IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  DELETE FROM maps WHERE id = p_target_id;
  UPDATE maps SET rank = rank - 1 WHERE rank > deleted_rank;
  RETURN true;
END;
$$;

-- 맵 순위 올리기
CREATE OR REPLACE FUNCTION public.move_map_up(p_token text, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users; current_rank integer; swap_id uuid;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') AND (me.role != 'user' OR NOT me.can_rank) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT rank INTO current_rank FROM maps WHERE id = p_target_id;
  IF current_rank IS NULL OR current_rank <= 1 THEN RETURN false; END IF;

  SELECT id INTO swap_id FROM maps WHERE rank = current_rank - 1;
  IF swap_id IS NULL THEN RETURN false; END IF;

  UPDATE maps SET rank = 0 WHERE id = p_target_id;
  UPDATE maps SET rank = current_rank WHERE id = swap_id;
  UPDATE maps SET rank = current_rank - 1 WHERE id = p_target_id;
  RETURN true;
END;
$$;

-- 맵 순위 내리기
CREATE OR REPLACE FUNCTION public.move_map_down(p_token text, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users; current_rank integer; max_rank integer; swap_id uuid;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') AND (me.role != 'user' OR NOT me.can_rank) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT rank INTO current_rank FROM maps WHERE id = p_target_id;
  SELECT MAX(rank) INTO max_rank FROM maps;
  IF current_rank IS NULL OR current_rank >= max_rank THEN RETURN false; END IF;

  SELECT id INTO swap_id FROM maps WHERE rank = current_rank + 1;
  IF swap_id IS NULL THEN RETURN false; END IF;

  UPDATE maps SET rank = 0 WHERE id = p_target_id;
  UPDATE maps SET rank = current_rank WHERE id = swap_id;
  UPDATE maps SET rank = current_rank + 1 WHERE id = p_target_id;
  RETURN true;
END;
$$;

-- 맵 수정
CREATE OR REPLACE FUNCTION public.update_map(
  p_token text, p_target_id uuid, p_name text, p_creator text, p_verifier text,
  p_difficulty text, p_map_id text, p_description text,
  p_screenshot text, p_video_type text, p_video_url text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users; result json;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') AND (me.role != 'user' OR NOT me.can_edit) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  UPDATE maps SET name = p_name, creator = p_creator, verifier = p_verifier,
    difficulty = p_difficulty, map_id = p_map_id, description = p_description,
    screenshot = p_screenshot, video_type = p_video_type, video_url = p_video_url
  WHERE id = p_target_id
  RETURNING row_to_json(maps.*) INTO result;

  IF result IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN result;
END;
$$;

-- ===== 9. INQUIRIES (문의함) =====

-- DROP TABLE IF EXISTS public.inquiries CASCADE;

CREATE TABLE IF NOT EXISTS public.inquiries (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  author_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  content text NOT NULL,
  status text DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can insert their own inquiries" ON public.inquiries;
CREATE POLICY "Users can insert their own inquiries" 
  ON public.inquiries FOR INSERT 
  WITH CHECK (true);

DROP POLICY IF EXISTS "Admins can view all inquiries" ON public.inquiries;
CREATE POLICY "Admins can view all inquiries" 
  ON public.inquiries FOR SELECT 
  USING (true);

-- 문의 남기기 함수
CREATE OR REPLACE FUNCTION public.add_inquiry(p_token text, p_content text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF p_content IS NULL OR trim(p_content) = '' THEN
    RAISE EXCEPTION 'EMPTY_CONTENT';
  END IF;

  INSERT INTO inquiries (author_id, author_name, content)
  VALUES (me.id, me.nickname, p_content);
  RETURN true;
END;
$$;

-- 문의함 목록 가져오기 (관리자 전용)
CREATE OR REPLACE FUNCTION public.get_inquiries(p_token text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  result json;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT json_agg(json_build_object(
    'id', i.id, 'author_name', i.author_name, 'content', i.content,
    'status', i.status, 'created_at', i.created_at
  ) ORDER BY i.created_at DESC) INTO result FROM inquiries i;

  RETURN COALESCE(result, '[]'::json);
END;
$$;

-- 문의 완료 처리 (관리자 전용)
CREATE OR REPLACE FUNCTION public.resolve_inquiry(p_token text, p_inquiry_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  UPDATE inquiries SET status = 'resolved' WHERE id = p_inquiry_id;
  RETURN true;
END;
$$;

-- ===== 10. MAP COMMENTS (맵 댓글) =====

-- DROP TABLE IF EXISTS public.map_comments CASCADE;

CREATE TABLE IF NOT EXISTS public.map_comments (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  map_id uuid REFERENCES public.maps(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  content text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.map_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view comments" ON public.map_comments;
CREATE POLICY "Anyone can view comments" ON public.map_comments FOR SELECT USING (true);

-- 댓글 작성
CREATE OR REPLACE FUNCTION public.add_map_comment(p_token text, p_map_id uuid, p_content text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  new_comment record;
BEGIN
  me := _verify_token(p_token);
  IF p_content IS NULL OR trim(p_content) = '' THEN
    RAISE EXCEPTION 'EMPTY_CONTENT';
  END IF;

  INSERT INTO map_comments (map_id, author_id, author_name, content)
  VALUES (p_map_id, me.id, me.nickname, p_content)
  RETURNING id, map_id, author_name, content, created_at INTO new_comment;

  RETURN row_to_json(new_comment);
END;
$$;

-- 댓글 목록 가져오기
CREATE OR REPLACE FUNCTION public.get_map_comments(p_map_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result json;
BEGIN
  SELECT json_agg(json_build_object(
    'id', mc.id, 'author_name', mc.author_name, 'content', mc.content,
    'created_at', mc.created_at, 'author_id', mc.author_id
  ) ORDER BY mc.created_at ASC) INTO result FROM map_comments mc WHERE map_id = p_map_id;

  RETURN COALESCE(result, '[]'::json);
END;
$$;

-- 댓글 삭제 (작성자 본인 또는 관리자/최고관리자 가능)
CREATE OR REPLACE FUNCTION public.delete_map_comment(p_token text, p_comment_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  target_comment map_comments;
BEGIN
  me := _verify_token(p_token);
  SELECT * INTO target_comment FROM map_comments WHERE id = p_comment_id;
  
  IF target_comment IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

  -- 본인이거나 관리자/최고관리자이면 삭제 가능
  IF target_comment.author_id != me.id AND me.role NOT IN ('admin', 'superadmin') THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  DELETE FROM map_comments WHERE id = p_comment_id;
  RETURN true;
END;
$$;

-- ===== 11. SUPERADMIN (최종 관리자) =====
CREATE OR REPLACE FUNCTION public.activate_superadmin(p_token text, p_super_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF p_super_code != '72002660' THEN
    RAISE EXCEPTION 'INVALID_SUPERADMIN_CODE';
  END IF;

  UPDATE users SET role = 'superadmin', can_add = true, can_edit = true, can_delete = true, can_rank = true
  WHERE id = me.id RETURNING * INTO me;

  RETURN json_build_object(
    'id', me.id, 'nickname', me.nickname, 'role', me.role,
    'can_add', me.can_add, 'can_edit', me.can_edit,
    'can_delete', me.can_delete, 'can_rank', me.can_rank,
    'bio', me.bio, 'score', me.score
  );
END;
$$;

-- ===== 12. MAP VOTES (투표/좋아요) =====

-- DROP TABLE IF EXISTS public.map_votes CASCADE;

CREATE TABLE IF NOT EXISTS public.map_votes (
  map_id uuid REFERENCES public.maps(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (map_id, user_id)
);

ALTER TABLE public.map_votes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view map votes" ON public.map_votes;
CREATE POLICY "Anyone can view map votes" ON public.map_votes FOR SELECT USING (true);

-- 투표 수 자동 계산 트리거
CREATE OR REPLACE FUNCTION public.update_map_vote_count()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.maps SET vote_count = vote_count + 1 WHERE id = NEW.map_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.maps SET vote_count = vote_count - 1 WHERE id = OLD.map_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trigger_map_vote_count ON public.map_votes;
CREATE TRIGGER trigger_map_vote_count
AFTER INSERT OR DELETE ON public.map_votes
FOR EACH ROW EXECUTE FUNCTION public.update_map_vote_count();

-- 투표 토글 기능 (프론트엔드 호출용)
CREATE OR REPLACE FUNCTION public.toggle_map_vote(p_token text, p_map_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  vote_exists boolean;
  new_count integer;
BEGIN
  me := _verify_token(p_token);
  
  SELECT EXISTS(SELECT 1 FROM map_votes WHERE map_id = p_map_id AND user_id = me.id) INTO vote_exists;
  
  IF vote_exists THEN
    DELETE FROM map_votes WHERE map_id = p_map_id AND user_id = me.id;
  ELSE
    INSERT INTO map_votes (map_id, user_id) VALUES (p_map_id, me.id);
  END IF;

  SELECT vote_count INTO new_count FROM maps WHERE id = p_map_id;

  RETURN json_build_object(
    'voted', NOT vote_exists,
    'vote_count', new_count
  );
END;
$$;

-- 내가 투표한 맵 목록 가져오기
CREATE OR REPLACE FUNCTION public.get_my_votes(p_token text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  result json;
BEGIN
  me := _verify_token(p_token);

  SELECT json_agg(map_id) INTO result FROM map_votes WHERE user_id = me.id;

  RETURN COALESCE(result, '[]'::json);
END;
$$;

-- ===== 13. NOTICES (공지사항) =====

-- DROP TABLE IF EXISTS public.notices CASCADE;
CREATE TABLE IF NOT EXISTS public.notices (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  author_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  content text NOT NULL,
  image_url text DEFAULT '',
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view notices" ON public.notices;
CREATE POLICY "Anyone can view notices" ON public.notices FOR SELECT USING (true);

-- 공지 올리기 (관리자 전용)
CREATE OR REPLACE FUNCTION public.add_notice(p_token text, p_content text, p_image_url text DEFAULT '')
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  
  INSERT INTO notices (author_id, author_name, content, image_url)
  VALUES (me.id, me.nickname, p_content, p_image_url);
  RETURN true;
END;
$$;

-- ===== 14. POLLS (투표) =====

-- DROP TABLE IF EXISTS public.polls CASCADE;
CREATE TABLE IF NOT EXISTS public.polls (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  author_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  content text NOT NULL,
  image_url text DEFAULT '',
  vote_v integer DEFAULT 0,
  vote_x integer DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

-- DROP TABLE IF EXISTS public.poll_votes CASCADE;
CREATE TABLE IF NOT EXISTS public.poll_votes (
  poll_id uuid REFERENCES public.polls(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  vote_type text CHECK (vote_type IN ('v', 'x')),
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (poll_id, user_id)
);

ALTER TABLE public.polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view polls" ON public.polls;
CREATE POLICY "Anyone can view polls" ON public.polls FOR SELECT USING (true);

DROP POLICY IF EXISTS "Anyone can view poll votes" ON public.poll_votes;
CREATE POLICY "Anyone can view poll votes" ON public.poll_votes FOR SELECT USING (true);

-- 투표 개설 (관리자 전용)
CREATE OR REPLACE FUNCTION public.add_poll(p_token text, p_content text, p_image_url text DEFAULT '')
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  
  INSERT INTO polls (author_id, author_name, content, image_url)
  VALUES (me.id, me.nickname, p_content, p_image_url);
  RETURN true;
END;
$$;

-- 투표 참여
CREATE OR REPLACE FUNCTION public.vote_poll(p_token text, p_poll_id uuid, p_vote_type text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  existing_vote text;
BEGIN
  me := _verify_token(p_token);
  
  SELECT vote_type INTO existing_vote FROM poll_votes WHERE poll_id = p_poll_id AND user_id = me.id;
  
  IF existing_vote IS NOT NULL THEN
    IF existing_vote = p_vote_type THEN
      DELETE FROM poll_votes WHERE poll_id = p_poll_id AND user_id = me.id;
      IF p_vote_type = 'v' THEN UPDATE polls SET vote_v = vote_v - 1 WHERE id = p_poll_id;
      ELSE UPDATE polls SET vote_x = vote_x - 1 WHERE id = p_poll_id; END IF;
    ELSE
      UPDATE poll_votes SET vote_type = p_vote_type WHERE poll_id = p_poll_id AND user_id = me.id;
      IF p_vote_type = 'v' THEN 
        UPDATE polls SET vote_v = vote_v + 1, vote_x = vote_x - 1 WHERE id = p_poll_id;
      ELSE 
        UPDATE polls SET vote_v = vote_v - 1, vote_x = vote_x + 1 WHERE id = p_poll_id; 
      END IF;
    END IF;
  ELSE
    INSERT INTO poll_votes (poll_id, user_id, vote_type) VALUES (p_poll_id, me.id, p_vote_type);
    IF p_vote_type = 'v' THEN UPDATE polls SET vote_v = vote_v + 1 WHERE id = p_poll_id;
    ELSE UPDATE polls SET vote_x = vote_x + 1 WHERE id = p_poll_id; END IF;
  END IF;
  
  RETURN true;
END;
$$;

-- 투표 목록 가져오기
CREATE OR REPLACE FUNCTION public.get_polls(p_token text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
  result json;
BEGIN
  IF p_token IS NOT NULL AND p_token != '' THEN
    BEGIN me := _verify_token(p_token); EXCEPTION WHEN OTHERS THEN me := NULL; END;
  END IF;

  SELECT json_agg(json_build_object(
    'id', p.id, 'author_name', p.author_name, 'content', p.content, 'image_url', p.image_url,
    'vote_v', p.vote_v, 'vote_x', p.vote_x, 'created_at', p.created_at,
    'my_vote', (SELECT vote_type FROM poll_votes WHERE poll_id = p.id AND user_id = me.id)
  ) ORDER BY p.created_at DESC) INTO result FROM polls p;

  RETURN COALESCE(result, '[]'::json);
END;
$$;

-- ===== 15. USER BIO & SCORE =====

-- 자기소개 수정 (본인)
CREATE OR REPLACE FUNCTION public.update_bio(p_token text, p_bio text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  UPDATE users SET bio = p_bio WHERE id = me.id;
  RETURN true;
END;
$$;

-- 자기소개 삭제 (관리자 이상)
CREATE OR REPLACE FUNCTION public.clear_bio(p_token text, p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  UPDATE users SET bio = '' WHERE id = p_target_id;
  RETURN true;
END;
$$;

-- 점수 업데이트 (관리자 이상)
CREATE OR REPLACE FUNCTION public.update_user_score(p_token text, p_target_id uuid, p_amount integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me users;
BEGIN
  me := _verify_token(p_token);
  IF me.role NOT IN ('admin', 'superadmin') THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  
  -- 최소 -1000, 최대 1000 보장
  UPDATE users SET score = GREATEST(-1000, LEAST(1000, score + p_amount))
  WHERE id = p_target_id;
  
  RETURN true;
END;
$$;

-- 공지사항 목록 가져오기
CREATE OR REPLACE FUNCTION public.get_notices()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result json;
BEGIN
  SELECT json_agg(json_build_object(
    'id', id, 'author_name', author_name, 'content', content, 'image_url', image_url, 'created_at', created_at
  ) ORDER BY created_at DESC) INTO result FROM notices;
  RETURN COALESCE(result, '[]'::json);
END;
$$;
