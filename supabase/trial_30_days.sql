-- Önce bu dosyanın tamamını Supabase SQL Editor'da çalıştırın, sonra web sürümünü yayınlayın.
-- Mevcut kayıtları, yetkileri ve Auth profil oluşturma fonksiyonunu değiştirmez.
BEGIN;

CREATE OR REPLACE FUNCTION public.set_new_trial_duration()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $trial_duration$
BEGIN
  NEW.trial_ends_at := statement_timestamp() + interval '720 hours';
  RETURN NEW;
END;
$trial_duration$;

REVOKE ALL ON FUNCTION public.set_new_trial_duration() FROM PUBLIC;

-- INSERT ile sınırlı olduğundan, mevcut deneme bitişleri ve yetkili panelde
-- kayıt oluşturulduktan sonra açıkça seçilen 7/14 günlük süreler korunur.
DROP TRIGGER IF EXISTS app_users_set_new_trial_duration ON public.app_users;
CREATE TRIGGER app_users_set_new_trial_duration
  BEFORE INSERT ON public.app_users
  FOR EACH ROW WHEN (NEW.is_trial IS TRUE)
  EXECUTE FUNCTION public.set_new_trial_duration();

COMMIT;
