-- =====================================================================================
-- Coach-SDR 2.0 · Migração P0 — papéis reais (sdr, gestor, admin), convites,
-- importações guiadas e autorização no servidor (RLS + funções SECURITY DEFINER).
--
-- COMO RODAR: Supabase › SQL Editor › colar este arquivo inteiro › Run.
--   • Roda numa transação única (BEGIN … COMMIT): se qualquer passo falhar, nada muda.
--   • É idempotente: pode rodar de novo sem duplicar nada.
--   • É defensiva: cada passo confere se a tabela/coluna existe antes de mexer.
--
-- SUPOSIÇÕES (o schema real não estava acessível; tudo inferido do código do front):
--   [S1] membros(user_id uuid, empresa_id <tipo de empresas.id>, papel text, nome text, email text, entrou timestamptz)
--        e um usuário pertence a UMA empresa (o front usa .maybeSingle()).
--   [S2] empresas(id, nome, codigo, perfil jsonb).
--   [S3] contatos, tentativas, oportunidades, exercicios, objecoes, optout, radar têm empresa_id
--        preenchido por DEFAULT/trigger (o front não envia empresa_id) — quando não tiverem, o escopo
--        da empresa é feito pelo user_id do dono da linha (via membros).
--   [S4] calls(id, user_id, inicio, dados, atualizado) — sem empresa_id (o Painel não envia).
--   [S5] evidencias(radar_id, …) — escopo herdado de radar.
--   [S6] criar_empresa(p_nome) e entrar_empresa(p_codigo, p_nome) já existem. Esta migração NÃO
--        reescreve o corpo delas: um trigger em membros garante o papel certo (ver bloco 4).
--   [S7] auth.uid() e auth.jwt() do Supabase disponíveis; gen_random_uuid() nativo (PG 13+).
--
-- O QUE MUDA PARA QUEM JÁ USA:
--   • Gestores atuais continuam gestores; SDRs continuam SDRs. Ninguém vira admin sozinho:
--     rode o UPDATE do bloco 12 (comentado) com o e-mail que deve ser administrador.
--   • Quem cria empresa nova continua entrando como GESTOR. Quem entra por código entra como SDR.
--   • Contatos antigos: responsavel_id recebe o user_id de quem importou (preserva o que cada SDR
--     via antes) e lista recebe a origem. Os ids alterados ficam em coach_backup_backfill.
--   • As políticas RLS antigas destas tabelas são SUBSTITUÍDAS (copiadas antes para
--     coach_backup_policies; o bloco de rollback no fim recria as antigas).
-- =====================================================================================

BEGIN;

-- -------------------------------------------------------------------------------------
-- 0. Cópia de segurança das políticas atuais (só na primeira execução)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coach_backup_policies (
  lote text NOT NULL, schemaname name, tablename name, policyname name, permissive text,
  roles name[], cmd text, qual text, with_check text, capturado timestamptz DEFAULT now()
);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.coach_backup_policies WHERE lote = 'p0') THEN
    INSERT INTO public.coach_backup_policies (lote, schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check)
    SELECT 'p0', schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('membros','empresas','contatos','tentativas','oportunidades','exercicios','objecoes',
                        'optout','radar','evidencias','calls');
    -- marcador para saber que o snapshot foi feito mesmo se não havia política nenhuma
    INSERT INTO public.coach_backup_policies (lote, tablename, policyname) VALUES ('p0', '_marcador', '_snapshot_feito');
  END IF;
END $$;
REVOKE ALL ON public.coach_backup_policies FROM anon, authenticated;

-- -------------------------------------------------------------------------------------
-- 1. membros: colunas, papel normalizado e CHECK com os 3 papéis
-- -------------------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  IF to_regclass('public.membros') IS NULL THEN RAISE EXCEPTION 'Tabela public.membros não existe: esta migração supõe o schema do Coach-SDR.'; END IF;
  ALTER TABLE public.membros ADD COLUMN IF NOT EXISTS nome text;   -- [S1]
  ALTER TABLE public.membros ADD COLUMN IF NOT EXISTS email text;  -- [S1]
  -- remove CHECKs antigos que citam "papel" (ex.: papel in ('gestor','sdr'))
  FOR r IN SELECT c.conname FROM pg_constraint c
           WHERE c.conrelid = 'public.membros'::regclass AND c.contype = 'c'
             AND pg_get_constraintdef(c.oid) ILIKE '%papel%' AND c.conname <> 'membros_papel_chk'
  LOOP EXECUTE format('ALTER TABLE public.membros DROP CONSTRAINT %I', r.conname); END LOOP;
END $$;

-- normaliza valores (o trigger do bloco 4 ainda não existe aqui)
UPDATE public.membros SET papel = 'admin' WHERE lower(trim(papel)) IN ('admin','administrador','administradora') AND papel <> 'admin';
UPDATE public.membros SET papel = 'gestor' WHERE lower(trim(papel)) IN ('gestor','gestora','manager') AND papel <> 'gestor';
UPDATE public.membros SET papel = 'sdr' WHERE papel IS NULL OR lower(trim(papel)) NOT IN ('sdr','gestor','admin');
UPDATE public.membros SET papel = lower(trim(papel)) WHERE papel <> lower(trim(papel));
ALTER TABLE public.membros ALTER COLUMN papel SET DEFAULT 'sdr';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.membros'::regclass AND conname = 'membros_papel_chk') THEN
    ALTER TABLE public.membros ADD CONSTRAINT membros_papel_chk CHECK (papel IN ('sdr','gestor','admin'));
  END IF;
END $$;
-- e-mail em membros ajuda a gestão do time; completa a partir do auth.users quando vazio
UPDATE public.membros m SET email = lower(u.email) FROM auth.users u WHERE u.id = m.user_id AND (m.email IS NULL OR m.email = '');

-- -------------------------------------------------------------------------------------
-- 2. Funções auxiliares (SECURITY DEFINER para evitar recursão de RLS em membros)
--    coach_minha_empresa() retorna o MESMO tipo de membros.empresa_id (uuid, bigint…).
-- -------------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO t FROM pg_attribute a
  WHERE a.attrelid = 'public.membros'::regclass AND a.attname = 'empresa_id' AND NOT a.attisdropped;
  IF t IS NULL THEN RAISE EXCEPTION 'membros.empresa_id não encontrado [S1]'; END IF;
  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION public.coach_minha_empresa() RETURNS %s
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
    $b$ SELECT m.empresa_id FROM public.membros m WHERE m.user_id = auth.uid() LIMIT 1 $b$ $f$, t);
END $$;

CREATE OR REPLACE FUNCTION public.coach_meu_papel() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT m.papel FROM public.membros m WHERE m.user_id = auth.uid() LIMIT 1 $$;

-- gestor ou admin = pode gerir a equipe da própria empresa
CREATE OR REPLACE FUNCTION public.coach_e_gestao() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(public.coach_meu_papel() IN ('gestor','admin'), false) $$;

CREATE OR REPLACE FUNCTION public.coach_e_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT coalesce(public.coach_meu_papel() = 'admin', false) $$;

-- telefone canônico BR: só dígitos, sem zeros à esquerda e sem DDI 55 (mesma regra do front)
CREATE OR REPLACE FUNCTION public.coach_tel_norm(t text) RETURNS text
LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN length(d) IN (12,13) AND left(d,2) = '55' THEN substr(d,3) ELSE d END
   FROM (SELECT ltrim(regexp_replace(coalesce(t,''), '\D', '', 'g'), '0') AS d) x $$;

-- Atalhos com os nomes pedidos: só são criados se ainda não existir função com esse nome
-- (se já existir uma sua, ela fica intacta e as políticas usam as coach_*).
DO $$
DECLARE t text;
BEGIN
  SELECT pg_get_function_result('public.coach_minha_empresa()'::regprocedure) INTO t;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='minha_empresa') THEN
    EXECUTE format('CREATE FUNCTION public.minha_empresa() RETURNS %s LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $b$ SELECT public.coach_minha_empresa() $b$', t);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND p.proname='meu_papel') THEN
    EXECUTE 'CREATE FUNCTION public.meu_papel() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $b$ SELECT public.coach_meu_papel() $b$';
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- 3. Colunas novas: contatos.responsavel_id / lista / importacao_id + defaults de dono
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.contatos') IS NULL THEN RAISE EXCEPTION 'Tabela public.contatos não existe.'; END IF;
  ALTER TABLE public.contatos ADD COLUMN IF NOT EXISTS responsavel_id uuid;  -- SDR dono do lead
  ALTER TABLE public.contatos ADD COLUMN IF NOT EXISTS lista text;           -- nome da lista/campanha
  ALTER TABLE public.contatos ADD COLUMN IF NOT EXISTS importacao_id uuid;   -- de qual importação veio
  CREATE INDEX IF NOT EXISTS contatos_responsavel_idx ON public.contatos (responsavel_id);
  CREATE INDEX IF NOT EXISTS contatos_lista_idx ON public.contatos (lista);
  CREATE INDEX IF NOT EXISTS contatos_tel_norm_idx ON public.contatos (public.coach_tel_norm(telefone));
END $$;

-- backfill (só preenche o que está vazio; registra o que mudou para o rollback)
CREATE TABLE IF NOT EXISTS public.coach_backup_backfill (tabela text, linha_id text, coluna text, feito timestamptz DEFAULT now());
REVOKE ALL ON public.coach_backup_backfill FROM anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='contatos' AND column_name='user_id') THEN
    INSERT INTO public.coach_backup_backfill (tabela, linha_id, coluna)
      SELECT 'contatos', id::text, 'responsavel_id' FROM public.contatos WHERE responsavel_id IS NULL AND user_id IS NOT NULL;
    UPDATE public.contatos SET responsavel_id = user_id WHERE responsavel_id IS NULL AND user_id IS NOT NULL;
  ELSE
    RAISE NOTICE 'contatos.user_id não existe: leads antigos ficam sem responsável até o gestor distribuir.';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='contatos' AND column_name='origem') THEN
    INSERT INTO public.coach_backup_backfill (tabela, linha_id, coluna)
      SELECT 'contatos', id::text, 'lista' FROM public.contatos WHERE lista IS NULL AND origem IS NOT NULL AND origem <> '';
    UPDATE public.contatos SET lista = origem WHERE lista IS NULL AND origem IS NOT NULL AND origem <> '';
  END IF;
END $$;

-- user_id / empresa_id com DEFAULT quando a coluna existe e ainda não tem default
DO $$
DECLARE tb text;
BEGIN
  FOREACH tb IN ARRAY ARRAY['contatos','tentativas','oportunidades','exercicios','objecoes','optout','radar','calls'] LOOP
    CONTINUE WHEN to_regclass('public.' || tb) IS NULL;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tb AND column_name='user_id' AND column_default IS NULL) THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN user_id SET DEFAULT auth.uid()', tb);
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tb AND column_name='empresa_id' AND column_default IS NULL) THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN empresa_id SET DEFAULT public.coach_minha_empresa()', tb);
    END IF;
  END LOOP;
END $$;

-- -------------------------------------------------------------------------------------
-- 4. Guarda de membros: papel e empresa só mudam pelas funções de gestão.
--    • INSERT feito por usuário (ex.: criar_empresa / entrar_empresa): o 1º membro da empresa
--      entra como 'gestor' (criador) e os demais como 'sdr' — qualquer papel enviado é ignorado.
--    • UPDATE de papel/empresa feito por usuário fora das RPCs: bloqueado.
--    • SQL Editor / service role (auth.uid() nulo): liberado, para manutenção manual.
-- -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.coach_membros_guarda() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(current_setting('coach.rpc', true), '') = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM public.membros m WHERE m.empresa_id = NEW.empresa_id) THEN NEW.papel := 'sdr';
    ELSE NEW.papel := 'gestor'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.papel IS DISTINCT FROM OLD.papel THEN
    RAISE EXCEPTION 'O papel só pode ser alterado por um gestor ou administrador, na gestão da equipe.' USING ERRCODE = '42501';
  END IF;
  IF NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Não é possível trocar de empresa por aqui.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS coach_membros_guarda ON public.membros;
CREATE TRIGGER coach_membros_guarda BEFORE INSERT OR UPDATE ON public.membros
  FOR EACH ROW EXECUTE FUNCTION public.coach_membros_guarda();

-- -------------------------------------------------------------------------------------
-- 5. Tabela de convites (e-mail + papel + token com validade)
-- -------------------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO t FROM pg_attribute a
  WHERE a.attrelid = 'public.membros'::regclass AND a.attname = 'empresa_id' AND NOT a.attisdropped;
  IF to_regclass('public.convites') IS NULL THEN
    EXECUTE format($f$
      CREATE TABLE public.convites (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        empresa_id %s NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
        email text NOT NULL,
        papel text NOT NULL DEFAULT 'sdr' CHECK (papel IN ('sdr','gestor','admin')),
        token text NOT NULL UNIQUE,
        expira timestamptz NOT NULL DEFAULT now() + interval '7 days',
        aceito boolean NOT NULL DEFAULT false,
        aceito_em timestamptz,
        aceito_por uuid,
        revogado boolean NOT NULL DEFAULT false,
        criado_por uuid DEFAULT auth.uid(),
        criado timestamptz NOT NULL DEFAULT now()
      )$f$, t);
  END IF;
  CREATE INDEX IF NOT EXISTS convites_empresa_idx ON public.convites (empresa_id, aceito, revogado);

-- -------------------------------------------------------------------------------------
-- 6. Histórico de importações de listas
-- -------------------------------------------------------------------------------------
  IF to_regclass('public.importacoes') IS NULL THEN
    EXECUTE format($f$
      CREATE TABLE public.importacoes (
        id uuid PRIMARY KEY,
        empresa_id %s NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
        criado_por uuid DEFAULT auth.uid(),
        criado timestamptz NOT NULL DEFAULT now(),
        concluido timestamptz,
        lista text NOT NULL,
        arquivo text,
        status text NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento','concluida','parcial','falhou')),
        total_linhas int DEFAULT 0, validos int DEFAULT 0, inseridos int DEFAULT 0,
        invalidos int DEFAULT 0, duplicados int DEFAULT 0, bloqueados int DEFAULT 0,
        distribuicao jsonb DEFAULT '{}'::jsonb,
        resumo jsonb DEFAULT '{}'::jsonb
      )$f$, t);
  END IF;
  CREATE INDEX IF NOT EXISTS importacoes_empresa_idx ON public.importacoes (empresa_id, criado DESC);
END $$;

-- -------------------------------------------------------------------------------------
-- 7. RPCs de equipe (todas SECURITY DEFINER, validam papel e empresa do chamador)
-- -------------------------------------------------------------------------------------

-- 7.1 criar_convite: só gestor/admin; gestor não convida admin
CREATE OR REPLACE FUNCTION public.criar_convite(p_email text, p_papel text DEFAULT 'sdr')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_meu text := public.coach_meu_papel();
  v_emp public.membros.empresa_id%TYPE := public.coach_minha_empresa();
  v_papel text := lower(trim(coalesce(p_papel, 'sdr')));
  v_email text := lower(trim(coalesce(p_email, '')));
  v_tok text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid; v_exp timestamptz := now() + interval '7 days';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre na sua conta para convidar.' USING ERRCODE = '42501'; END IF;
  IF v_meu IS NULL OR v_meu NOT IN ('gestor','admin') THEN RAISE EXCEPTION 'Só gestor ou administrador convida pessoas.' USING ERRCODE = '42501'; END IF;
  IF v_papel NOT IN ('sdr','gestor','admin') THEN RAISE EXCEPTION 'Papel inválido: use sdr, gestor ou admin.'; END IF;
  IF v_papel = 'admin' AND v_meu <> 'admin' THEN RAISE EXCEPTION 'Só um administrador pode convidar outro administrador.' USING ERRCODE = '42501'; END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'E-mail inválido.'; END IF;
  IF EXISTS (SELECT 1 FROM public.membros m WHERE m.empresa_id = v_emp AND lower(m.email) = v_email) THEN
    RAISE EXCEPTION 'Essa pessoa já está no time. Para mudar o acesso dela, altere o papel na lista do time.';
  END IF;
  UPDATE public.convites SET revogado = true WHERE empresa_id = v_emp AND lower(email) = v_email AND NOT aceito AND NOT revogado;
  INSERT INTO public.convites (empresa_id, email, papel, token, expira, criado_por)
  VALUES (v_emp, v_email, v_papel, v_tok, v_exp, auth.uid()) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'token', v_tok, 'email', v_email, 'papel', v_papel, 'expira', v_exp);
END $$;

-- 7.2 ver_convite: mostra empresa/papel de um token antes de aceitar (não revela dados do time)
CREATE OR REPLACE FUNCTION public.ver_convite(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; v_nome text;
BEGIN
  SELECT * INTO c FROM public.convites WHERE token = p_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('valido', false, 'motivo', 'Convite não encontrado. Confira o link ou peça um novo.'); END IF;
  SELECT e.nome INTO v_nome FROM public.empresas e WHERE e.id = c.empresa_id;
  RETURN jsonb_build_object(
    'valido', NOT c.aceito AND NOT c.revogado AND c.expira > now(),
    'motivo', CASE WHEN c.aceito THEN 'Este convite já foi usado.' WHEN c.revogado THEN 'Este convite foi cancelado. Peça um novo.'
                   WHEN c.expira <= now() THEN 'Este convite expirou. Peça um novo ao gestor.' ELSE NULL END,
    'empresa', v_nome, 'papel', c.papel,
    'email', regexp_replace(c.email, '^(.)[^@]*', '\1***'), 'expira', c.expira);
END $$;

-- 7.3 aceitar_convite: o e-mail da conta precisa ser o do convite
CREATE OR REPLACE FUNCTION public.aceitar_convite(p_token text, p_nome text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; v_email text; v_atual public.membros%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre ou crie sua conta para aceitar o convite.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.convites WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Convite não encontrado.'; END IF;
  IF c.aceito THEN RAISE EXCEPTION 'Este convite já foi usado.'; END IF;
  IF c.revogado THEN RAISE EXCEPTION 'Este convite foi cancelado. Peça um novo.'; END IF;
  IF c.expira <= now() THEN RAISE EXCEPTION 'Este convite expirou. Peça um novo ao gestor.'; END IF;
  v_email := lower(coalesce(auth.jwt() ->> 'email', (SELECT u.email FROM auth.users u WHERE u.id = auth.uid())));
  IF v_email IS DISTINCT FROM lower(c.email) THEN
    RAISE EXCEPTION 'Este convite foi enviado para outro e-mail. Entre com a conta do e-mail convidado.' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('coach.rpc', 'on', true);
  SELECT * INTO v_atual FROM public.membros WHERE user_id = auth.uid();
  IF FOUND THEN
    IF v_atual.empresa_id IS DISTINCT FROM c.empresa_id THEN
      RAISE EXCEPTION 'Sua conta já está em outra empresa. Peça ao gestor dela para remover você antes de aceitar.';
    END IF;
    UPDATE public.membros SET papel = c.papel, nome = coalesce(nullif(trim(p_nome), ''), nome), email = v_email WHERE user_id = auth.uid();
  ELSE
    INSERT INTO public.membros (user_id, empresa_id, papel, nome, email)
    VALUES (auth.uid(), c.empresa_id, c.papel, nullif(trim(p_nome), ''), v_email);
  END IF;
  UPDATE public.convites SET aceito = true, aceito_em = now(), aceito_por = auth.uid() WHERE id = c.id;
  PERFORM set_config('coach.rpc', 'off', true);
  RETURN jsonb_build_object('empresa_id', c.empresa_id, 'papel', c.papel);
END $$;

-- 7.4 revogar_convite
CREATE OR REPLACE FUNCTION public.revogar_convite(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.coach_e_gestao() THEN RAISE EXCEPTION 'Só gestor ou administrador cancela convites.' USING ERRCODE = '42501'; END IF;
  UPDATE public.convites SET revogado = true
  WHERE id = p_id AND empresa_id = public.coach_minha_empresa() AND NOT aceito
    AND (papel <> 'admin' OR public.coach_e_admin());
END $$;

-- 7.5 alterar_papel: gestor alterna sdr↔gestor; só admin mexe com admin; nunca fica sem admin
CREATE OR REPLACE FUNCTION public.alterar_papel(p_user uuid, p_papel text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_meu text := public.coach_meu_papel();
  v_emp public.membros.empresa_id%TYPE := public.coach_minha_empresa();
  v_novo text := lower(trim(coalesce(p_papel, '')));
  v_alvo public.membros%ROWTYPE;
BEGIN
  IF v_meu IS NULL OR v_meu NOT IN ('gestor','admin') THEN RAISE EXCEPTION 'Só gestor ou administrador altera papéis.' USING ERRCODE = '42501'; END IF;
  IF v_novo NOT IN ('sdr','gestor','admin') THEN RAISE EXCEPTION 'Papel inválido: use sdr, gestor ou admin.'; END IF;
  SELECT * INTO v_alvo FROM public.membros WHERE user_id = p_user AND empresa_id = v_emp;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pessoa não encontrada no seu time.'; END IF;
  IF v_meu = 'gestor' AND (v_novo = 'admin' OR v_alvo.papel = 'admin') THEN
    RAISE EXCEPTION 'Só um administrador pode dar ou tirar acesso de administrador.' USING ERRCODE = '42501';
  END IF;
  IF v_alvo.papel = 'admin' AND v_novo <> 'admin'
     AND (SELECT count(*) FROM public.membros WHERE empresa_id = v_emp AND papel = 'admin') <= 1 THEN
    RAISE EXCEPTION 'A empresa ficaria sem administrador. Promova outra pessoa antes.';
  END IF;
  PERFORM set_config('coach.rpc', 'on', true);
  UPDATE public.membros SET papel = v_novo WHERE user_id = p_user AND empresa_id = v_emp;
  PERFORM set_config('coach.rpc', 'off', true);
  RETURN jsonb_build_object('user_id', p_user, 'papel', v_novo);
END $$;

-- 7.6 remover_membro: leads da pessoa voltam a ficar sem responsável (para redistribuir)
CREATE OR REPLACE FUNCTION public.remover_membro(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_meu text := public.coach_meu_papel();
  v_emp public.membros.empresa_id%TYPE := public.coach_minha_empresa();
  v_alvo public.membros%ROWTYPE; n int := 0;
BEGIN
  IF v_meu IS NULL OR v_meu NOT IN ('gestor','admin') THEN RAISE EXCEPTION 'Só gestor ou administrador remove pessoas do time.' USING ERRCODE = '42501'; END IF;
  IF p_user = auth.uid() THEN RAISE EXCEPTION 'Você não pode remover a si mesmo. Peça a outro gestor ou administrador.'; END IF;
  SELECT * INTO v_alvo FROM public.membros WHERE user_id = p_user AND empresa_id = v_emp;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pessoa não encontrada no seu time.'; END IF;
  IF v_alvo.papel = 'admin' AND v_meu <> 'admin' THEN RAISE EXCEPTION 'Só um administrador remove outro administrador.' USING ERRCODE = '42501'; END IF;
  UPDATE public.contatos SET responsavel_id = NULL WHERE responsavel_id = p_user;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.membros WHERE user_id = p_user AND empresa_id = v_emp;
  RETURN jsonb_build_object('removido', p_user, 'leads_liberados', n);
END $$;

-- 7.7 importar_lista: insere um lote de contatos já validados no front, de forma atômica.
--     • só gestor/admin; idempotente por p_importacao (reenviar o mesmo id não duplica a importação concluída);
--     • revalida no servidor: telefone, duplicado no lote, duplicado na base da empresa, responsável do time;
--     • lotes grandes: o front chama várias vezes com o mesmo p_importacao e p_final=true no último.
CREATE OR REPLACE FUNCTION public.importar_lista(
  p_importacao uuid, p_lista text, p_arquivo text, p_linhas jsonb,
  p_resumo jsonb DEFAULT '{}'::jsonb, p_final boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_emp public.membros.empresa_id%TYPE := public.coach_minha_empresa();
  v_imp public.importacoes%ROWTYPE;
  v_cols text[]; v_lista_cols text; v_arr jsonb := '[]'::jsonb; v_extra jsonb;
  n_ins int := 0; n_dup int := 0; n_inv int := 0; n_resp int := 0;
  v_tem_emp boolean; v_tem_user boolean;
BEGIN
  IF NOT public.coach_e_gestao() THEN RAISE EXCEPTION 'Só gestor ou administrador importa listas.' USING ERRCODE = '42501'; END IF;
  IF p_importacao IS NULL THEN RAISE EXCEPTION 'Importação sem identificador.'; END IF;
  IF coalesce(trim(p_lista), '') = '' THEN RAISE EXCEPTION 'Dê um nome à lista antes de importar.'; END IF;
  IF p_linhas IS NULL OR jsonb_typeof(p_linhas) <> 'array' THEN RAISE EXCEPTION 'Formato de linhas inválido.'; END IF;
  IF jsonb_array_length(p_linhas) > 5000 THEN RAISE EXCEPTION 'Lote grande demais (máx. 5.000 linhas por envio).'; END IF;

  -- idempotência: o mesmo id de importação não roda duas vezes depois de concluído
  SELECT * INTO v_imp FROM public.importacoes WHERE id = p_importacao FOR UPDATE;
  IF FOUND THEN
    IF v_imp.empresa_id IS DISTINCT FROM v_emp THEN RAISE EXCEPTION 'Importação de outra empresa.' USING ERRCODE = '42501'; END IF;
    IF v_imp.status = 'concluida' THEN
      RETURN jsonb_build_object('importacao_id', v_imp.id, 'ja_concluida', true, 'inseridos', 0, 'duplicados', 0, 'invalidos', 0,
                                'total_inseridos', v_imp.inseridos, 'status', v_imp.status);
    END IF;
  ELSE
    INSERT INTO public.importacoes (id, empresa_id, criado_por, lista, arquivo, status, resumo, distribuicao, total_linhas, validos, invalidos, duplicados, bloqueados)
    VALUES (p_importacao, v_emp, auth.uid(), trim(p_lista), p_arquivo, 'em_andamento', coalesce(p_resumo, '{}'::jsonb),
            coalesce(p_resumo -> 'distribuicao', '{}'::jsonb),
            coalesce((p_resumo ->> 'total')::int, 0), coalesce((p_resumo ->> 'validos')::int, 0),
            coalesce((p_resumo ->> 'invalidos')::int, 0), coalesce((p_resumo ->> 'duplicados')::int, 0),
            coalesce((p_resumo ->> 'bloqueados')::int, 0))
    RETURNING * INTO v_imp;
  END IF;

  SELECT array_agg(column_name::text) INTO v_cols FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'contatos'
    AND column_name IN ('nome','empresa_nome','cargo','telefone','email','segmento','origem','entrada_base','responsavel_id','lista','importacao_id','empresa_id','user_id');
  v_tem_emp := 'empresa_id' = ANY(v_cols); v_tem_user := 'user_id' = ANY(v_cols);
  v_extra := jsonb_build_object('lista', trim(p_lista), 'importacao_id', p_importacao)
          || CASE WHEN v_tem_emp THEN jsonb_build_object('empresa_id', v_emp) ELSE '{}'::jsonb END
          || CASE WHEN v_tem_user THEN jsonb_build_object('user_id', auth.uid()) ELSE '{}'::jsonb END;

  -- revalidação em conjunto (sem laço): telefone, duplicado no lote, duplicado na base, responsável do time
  EXECUTE format($q$
    WITH src AS (
      SELECT x.e, x.ord, public.coach_tel_norm(x.e ->> 'telefone') AS tel
      FROM jsonb_array_elements($1) WITH ORDINALITY AS x(e, ord)
    ), cls AS (
      SELECT s.*,
        CASE WHEN length(s.tel) NOT IN (10, 11) THEN 'invalido'
             WHEN row_number() OVER (PARTITION BY s.tel ORDER BY s.ord) > 1 THEN 'dup'
             WHEN EXISTS (SELECT 1 FROM public.contatos c WHERE public.coach_tel_norm(c.telefone) = s.tel AND %s) THEN 'dup'
             ELSE 'ok' END AS st,
        CASE WHEN (s.e ->> 'responsavel_id') ~ '^[0-9a-fA-F-]{36}$' THEN (s.e ->> 'responsavel_id')::uuid END AS resp_in
      FROM src s
    ), fin AS (
      SELECT c.*, CASE WHEN c.resp_in IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = $2) THEN c.resp_in END AS resp
      FROM cls c WHERE c.st = 'ok'
    )
    SELECT (SELECT count(*) FROM cls WHERE st = 'invalido'),
           (SELECT count(*) FROM cls WHERE st = 'dup'),
           (SELECT count(*) FROM fin WHERE resp_in IS NOT NULL AND resp IS NULL),
           coalesce((SELECT jsonb_agg(
              (f.e - 'responsavel_id' - 'telefone' - 'lista' - 'importacao_id' - 'empresa_id' - 'user_id'
                   - CASE WHEN coalesce(f.e ->> 'entrada_base', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN '' ELSE 'entrada_base' END)
              || jsonb_build_object('telefone', f.tel, 'responsavel_id', f.resp) || $3
              ORDER BY f.ord) FROM fin f), '[]'::jsonb)
  $q$, CASE WHEN v_tem_emp THEN 'c.empresa_id = $2' ELSE 'true' END)
  INTO n_inv, n_dup, n_resp, v_arr USING p_linhas, v_emp, v_extra;

  IF jsonb_array_length(v_arr) > 0 THEN
    SELECT string_agg(quote_ident(c), ',') INTO v_lista_cols FROM unnest(v_cols) c;
    EXECUTE format('INSERT INTO public.contatos (%1$s) SELECT %1$s FROM jsonb_populate_recordset(NULL::public.contatos, $1)', v_lista_cols) USING v_arr;
    GET DIAGNOSTICS n_ins = ROW_COUNT;
  END IF;

  UPDATE public.importacoes SET
    inseridos = inseridos + n_ins,
    resumo = coalesce(resumo, '{}'::jsonb) || jsonb_build_object(
      'servidor_duplicados', coalesce((resumo ->> 'servidor_duplicados')::int, 0) + n_dup,
      'servidor_invalidos', coalesce((resumo ->> 'servidor_invalidos')::int, 0) + n_inv,
      'servidor_sem_responsavel', coalesce((resumo ->> 'servidor_sem_responsavel')::int, 0) + n_resp),
    status = CASE WHEN p_final THEN 'concluida' ELSE status END,
    concluido = CASE WHEN p_final THEN now() ELSE concluido END
  WHERE id = p_importacao RETURNING * INTO v_imp;

  RETURN jsonb_build_object('importacao_id', p_importacao, 'inseridos', n_ins, 'duplicados', n_dup, 'invalidos', n_inv,
                            'responsavel_invalido', n_resp, 'total_inseridos', v_imp.inseridos, 'status', v_imp.status);
END $$;

-- permissões de execução: ninguém anônimo, exceto ver_convite (a tela de convite aparece antes do login)
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['coach_minha_empresa()','coach_meu_papel()','coach_e_gestao()','coach_e_admin()',
                           'criar_convite(text,text)','aceitar_convite(text,text)','revogar_convite(uuid)',
                           'alterar_papel(uuid,text)','remover_membro(uuid)',
                           'importar_lista(uuid,text,text,jsonb,jsonb,boolean)','ver_convite(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.ver_convite(text) TO anon;
  GRANT EXECUTE ON FUNCTION public.coach_tel_norm(text) TO authenticated;
END $$;

-- -------------------------------------------------------------------------------------
-- 8. RLS — remove as políticas antigas destas tabelas (copiadas no bloco 0) e recria por papel
--    Regra: SDR vê só o que é dele; gestor/admin veem tudo da própria empresa; ninguém vê outra empresa.
-- -------------------------------------------------------------------------------------
DO $$
DECLARE
  tb text; r record; esc text; tem_emp boolean; tem_user boolean;
  donos text[] := ARRAY['calls','tentativas','oportunidades','exercicios','objecoes'];
  todas text[] := ARRAY['membros','empresas','contatos','tentativas','oportunidades','exercicios','objecoes','optout','radar','evidencias','calls','convites','importacoes'];
BEGIN
  FOREACH tb IN ARRAY todas LOOP
    IF to_regclass('public.' || tb) IS NULL THEN RAISE NOTICE 'Tabela % não existe: pulando.', tb; CONTINUE; END IF;
    FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tb LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, tb);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tb);
  END LOOP;

  -- 8.1 tabelas "do dono" (cada linha tem um SDR dono em user_id)
  FOREACH tb IN ARRAY donos LOOP
    CONTINUE WHEN to_regclass('public.' || tb) IS NULL;
    tem_emp := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tb AND column_name='empresa_id');
    tem_user := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tb AND column_name='user_id');
    IF NOT tem_user THEN RAISE NOTICE '%.user_id não existe: tabela fica só para gestão da empresa.', tb; END IF;
    esc := CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()'
                WHEN tem_user THEN 'user_id IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = public.coach_minha_empresa())'
                ELSE 'false' END;
    EXECUTE format('CREATE POLICY coach_sel ON public.%I FOR SELECT TO authenticated USING (%s OR (public.coach_e_gestao() AND %s))',
                   tb, CASE WHEN tem_user THEN 'user_id = auth.uid()' ELSE 'false' END, esc);
    EXECUTE format('CREATE POLICY coach_ins ON public.%I FOR INSERT TO authenticated WITH CHECK (%s AND %s)',
                   tb, CASE WHEN tem_user THEN 'user_id = auth.uid()' ELSE 'public.coach_e_gestao()' END,
                   CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()' ELSE 'true' END);
    EXECUTE format('CREATE POLICY coach_upd ON public.%1$I FOR UPDATE TO authenticated USING (%2$s) WITH CHECK (%2$s)',
                   tb, format('(%s OR (public.coach_e_gestao() AND %s))', CASE WHEN tem_user THEN 'user_id = auth.uid()' ELSE 'false' END, esc));
    -- apagar: o dono, ou o admin da empresa (gestor não apaga ligações/tentativas de SDR)
    EXECUTE format('CREATE POLICY coach_del ON public.%I FOR DELETE TO authenticated USING (%s OR (public.coach_e_admin() AND %s))',
                   tb, CASE WHEN tem_user THEN 'user_id = auth.uid()' ELSE 'false' END, esc);
  END LOOP;

  -- 8.2 contatos: SDR vê só os atribuídos a ele; inserir/editar/apagar só gestor/admin
  tem_emp := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='contatos' AND column_name='empresa_id');
  esc := CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()'
              ELSE 'coalesce(responsavel_id, user_id) IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = public.coach_minha_empresa())' END;
  EXECUTE format('CREATE POLICY coach_sel ON public.contatos FOR SELECT TO authenticated USING (responsavel_id = auth.uid() OR (public.coach_e_gestao() AND %s))', esc);
  EXECUTE format($p$CREATE POLICY coach_ins ON public.contatos FOR INSERT TO authenticated WITH CHECK (public.coach_e_gestao() AND %s
                 AND (responsavel_id IS NULL OR responsavel_id IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = public.coach_minha_empresa())))$p$,
                 CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()' ELSE 'true' END);
  EXECUTE format($p$CREATE POLICY coach_upd ON public.contatos FOR UPDATE TO authenticated USING (public.coach_e_gestao() AND %1$s)
                 WITH CHECK (public.coach_e_gestao() AND %1$s
                 AND (responsavel_id IS NULL OR responsavel_id IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = public.coach_minha_empresa())))$p$, esc);
  EXECUTE format('CREATE POLICY coach_del ON public.contatos FOR DELETE TO authenticated USING (public.coach_e_gestao() AND %s)', esc);

  -- 8.3 optout: todo o time lê (a fila precisa respeitar); só gestor/admin altera
  IF to_regclass('public.optout') IS NOT NULL THEN
    tem_emp := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='optout' AND column_name='empresa_id');
    esc := CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()' ELSE 'true' END;
    IF NOT tem_emp THEN RAISE NOTICE 'optout.empresa_id não existe: o opt-out fica global (todas as empresas leem).'; END IF;
    EXECUTE format('CREATE POLICY coach_sel ON public.optout FOR SELECT TO authenticated USING (%s)', esc);
    EXECUTE format('CREATE POLICY coach_ins ON public.optout FOR INSERT TO authenticated WITH CHECK (public.coach_e_gestao() AND %s)', esc);
    EXECUTE format('CREATE POLICY coach_upd ON public.optout FOR UPDATE TO authenticated USING (public.coach_e_gestao() AND %1$s) WITH CHECK (public.coach_e_gestao() AND %1$s)', esc);
    EXECUTE format('CREATE POLICY coach_del ON public.optout FOR DELETE TO authenticated USING (public.coach_e_gestao() AND %s)', esc);
  END IF;

  -- 8.4 radar: briefing é compartilhado com o time inteiro (cache da empresa)
  IF to_regclass('public.radar') IS NOT NULL THEN
    tem_emp := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='radar' AND column_name='empresa_id');
    esc := CASE WHEN tem_emp THEN 'empresa_id = public.coach_minha_empresa()'
                ELSE 'user_id IN (SELECT m.user_id FROM public.membros m WHERE m.empresa_id = public.coach_minha_empresa())' END;
    EXECUTE format('CREATE POLICY coach_all ON public.radar FOR ALL TO authenticated USING (%1$s) WITH CHECK (%1$s)', esc);
  END IF;
  IF to_regclass('public.evidencias') IS NOT NULL THEN
    EXECUTE 'CREATE POLICY coach_all ON public.evidencias FOR ALL TO authenticated USING (radar_id IN (SELECT r.id FROM public.radar r)) WITH CHECK (radar_id IN (SELECT r.id FROM public.radar r))';
  END IF;

  -- 8.5 empresas: lê a própria; só gestor/admin edita o perfil (critérios, regras, metas)
  EXECUTE 'CREATE POLICY coach_sel ON public.empresas FOR SELECT TO authenticated USING (id = public.coach_minha_empresa())';
  EXECUTE 'CREATE POLICY coach_upd ON public.empresas FOR UPDATE TO authenticated USING (public.coach_e_gestao() AND id = public.coach_minha_empresa()) WITH CHECK (public.coach_e_gestao() AND id = public.coach_minha_empresa())';

  -- 8.6 membros: o time se enxerga (nomes); cada um só edita o próprio nome; papel/empresa só por RPC
  EXECUTE 'CREATE POLICY coach_sel ON public.membros FOR SELECT TO authenticated USING (user_id = auth.uid() OR empresa_id = public.coach_minha_empresa())';
  EXECUTE 'CREATE POLICY coach_upd ON public.membros FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())';

  -- 8.7 convites e importações: só gestão da própria empresa lê; escrita apenas pelas RPCs
  EXECUTE 'CREATE POLICY coach_sel ON public.convites FOR SELECT TO authenticated USING (public.coach_e_gestao() AND empresa_id = public.coach_minha_empresa() AND (papel <> ''admin'' OR public.coach_e_admin()))';
  EXECUTE 'CREATE POLICY coach_sel ON public.importacoes FOR SELECT TO authenticated USING (public.coach_e_gestao() AND empresa_id = public.coach_minha_empresa())';
END $$;

-- -------------------------------------------------------------------------------------
-- 9. Privilégios de tabela (camada extra além da RLS)
-- -------------------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON public.convites FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.importacoes FROM anon, authenticated;
GRANT SELECT ON public.convites, public.importacoes TO authenticated;
-- membros: o usuário só pode atualizar a coluna nome diretamente
REVOKE UPDATE ON public.membros FROM anon, authenticated;
GRANT UPDATE (nome) ON public.membros TO authenticated;
GRANT SELECT ON public.membros TO authenticated;

-- criar_empresa / entrar_empresa: se forem SECURITY INVOKER, precisam de INSERT direto.
-- Neste caso liberamos INSERT apenas para a própria linha e avisamos (o trigger do bloco 4 fixa o papel).
DO $$
DECLARE invoker boolean;
BEGIN
  SELECT bool_or(NOT p.prosecdef) INTO invoker FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname IN ('criar_empresa','entrar_empresa');
  IF coalesce(invoker, false) THEN
    RAISE NOTICE 'criar_empresa/entrar_empresa são SECURITY INVOKER: mantendo INSERT próprio em membros/empresas. Recomendado: torná-las SECURITY DEFINER.';
    EXECUTE 'CREATE POLICY coach_ins_proprio ON public.membros FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND NOT EXISTS (SELECT 1 FROM public.membros x WHERE x.user_id = auth.uid()))';
    EXECUTE 'CREATE POLICY coach_ins ON public.empresas FOR INSERT TO authenticated WITH CHECK (true)';
  ELSE
    REVOKE INSERT, DELETE ON public.membros FROM anon, authenticated;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- 10. (Informativo) entrar_empresa continua com a mesma assinatura e corpo; o trigger do bloco 4
--     garante que quem entra por código entra como 'sdr'. Convite com papel = criar_convite/aceitar_convite.
-- -------------------------------------------------------------------------------------

-- -------------------------------------------------------------------------------------
-- 11. Conferência rápida (aparece como NOTICE no resultado)
-- -------------------------------------------------------------------------------------
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE 'coach_%';
  RAISE NOTICE 'Coach-SDR P0: % políticas coach_* ativas. Papéis: %', n,
    (SELECT string_agg(papel || '=' || c, ', ') FROM (SELECT papel, count(*) c FROM public.membros GROUP BY papel) x);
END $$;

COMMIT;

-- =====================================================================================
-- 12. ADMINISTRADOR — ESCOLHA UM E-MAIL E RODE SEPARADAMENTE (depois do COMMIT acima).
--     Torna administrador o gestor atual da empresa do Alisson. Descomente UMA das linhas.
-- =====================================================================================
--     Conta escolhida pelo Alisson em 2026-12-18: alissongreisson09@gmail.com
--     A conta precisa já ter entrado no app (existir em auth.users e em membros).
-- UPDATE public.membros SET papel = 'admin' WHERE user_id = (SELECT id FROM auth.users WHERE lower(email) = 'alissongreisson09@gmail.com');
-- Conferir:
-- SELECT m.papel, u.email, e.nome FROM public.membros m JOIN auth.users u ON u.id = m.user_id JOIN public.empresas e ON e.id = m.empresa_id ORDER BY e.nome, m.papel;

-- =====================================================================================
-- 13. ROLLBACK (comentado). Desfaz a autorização P0 e recria as políticas antigas.
--     Não apaga convites/importações nem as colunas novas de contatos (sem perda de dados);
--     os DROPs destrutivos estão separados e marcados.
-- =====================================================================================
-- BEGIN;
-- DO $$
-- DECLARE r record; tb text;
-- BEGIN
--   FOREACH tb IN ARRAY ARRAY['membros','empresas','contatos','tentativas','oportunidades','exercicios','objecoes','optout','radar','evidencias','calls','convites','importacoes'] LOOP
--     CONTINUE WHEN to_regclass('public.' || tb) IS NULL;
--     FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tb AND policyname LIKE 'coach_%' LOOP
--       EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, tb);
--     END LOOP;
--   END LOOP;
--   FOR r IN SELECT * FROM public.coach_backup_policies WHERE lote = 'p0' AND tablename <> '_marcador' LOOP
--     EXECUTE format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s %s %s', r.policyname, r.schemaname, r.tablename, r.permissive, r.cmd,
--       array_to_string(r.roles, ', '),
--       CASE WHEN r.qual IS NOT NULL THEN 'USING (' || r.qual || ')' ELSE '' END,
--       CASE WHEN r.with_check IS NOT NULL THEN 'WITH CHECK (' || r.with_check || ')' ELSE '' END);
--   END LOOP;
-- END $$;
-- DROP TRIGGER IF EXISTS coach_membros_guarda ON public.membros;
-- DROP FUNCTION IF EXISTS public.coach_membros_guarda();
-- GRANT INSERT, UPDATE, DELETE ON public.membros TO authenticated;
-- -- papel volta a aceitar só gestor/sdr: admins viram gestores
-- UPDATE public.membros SET papel = 'gestor' WHERE papel = 'admin';
-- ALTER TABLE public.membros DROP CONSTRAINT IF EXISTS membros_papel_chk;
-- ALTER TABLE public.membros ADD CONSTRAINT membros_papel_check CHECK (papel IN ('gestor','sdr'));
-- DROP FUNCTION IF EXISTS public.criar_convite(text,text), public.ver_convite(text), public.aceitar_convite(text,text),
--   public.revogar_convite(uuid), public.alterar_papel(uuid,text), public.remover_membro(uuid),
--   public.importar_lista(uuid,text,text,jsonb,jsonb,boolean);
-- -- (opcional) desfaz o backfill de contatos:
-- -- UPDATE public.contatos c SET responsavel_id = NULL FROM public.coach_backup_backfill b WHERE b.tabela='contatos' AND b.coluna='responsavel_id' AND b.linha_id = c.id::text;
-- -- UPDATE public.contatos c SET lista = NULL FROM public.coach_backup_backfill b WHERE b.tabela='contatos' AND b.coluna='lista' AND b.linha_id = c.id::text;
-- COMMIT;
-- -- DESTRUTIVO (perde histórico de convites e importações) — só se tiver certeza:
-- -- DROP TABLE IF EXISTS public.convites, public.importacoes;
-- -- DROP FUNCTION IF EXISTS public.coach_minha_empresa(), public.coach_meu_papel(), public.coach_e_gestao(), public.coach_e_admin();
