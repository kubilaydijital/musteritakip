import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { supabase } from '../supabaseClient.js'
import { authenticatedNetlifyFetch } from '../lib/netlify.js'
import Layout from '../components/Layout.jsx'
import usePageMeta from '../usePageMeta.js'

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7) }

const BUSINESS_TYPES = ['Güzellik salonu', 'Kuaför', 'Diş kliniği', 'Gayrimenkul', 'Hukuk bürosu', 'Diğer']
// +90 ile başlayıp ardından 5 ile başlayan 10 haneli Türkiye cep telefonu formatı.
const PHONE_RE = /^\+905\d{9}$/

export default function Trial() {
  usePageMeta('30 Gün Ücretsiz Dene', 'Kredi kartı gerekmez. Hesabınızı oluşturun, Müşteri Takip’i 30 gün ücretsiz deneyin.')
  const [form, setForm] = useState({ businessName: '', contactName: '', phone: '+90', email: '', password: '', businessType: '' })
  const [status, setStatus] = useState('idle') // idle | submitting | done | error
  const [errorMsg, setErrorMsg] = useState('')
  const [phoneErr, setPhoneErr] = useState('')
  const [trialEndLabel, setTrialEndLabel] = useState('')

  function set(k, v) { setForm((f) => ({ ...f, [k]: v })) }

  async function submit(e) {
    e.preventDefault()
    if (status === 'submitting') return
    if (!form.businessName.trim() || !form.contactName.trim() || !form.email.trim() || !form.password.trim()) return
    if (!PHONE_RE.test(form.phone.trim())) {
      setPhoneErr('Telefon numarası +90 ile başlayıp 5 ile devam eden 10 haneli olmalı. Örnek: +905551234567')
      return
    }
    if (form.password.trim().length < 6) {
      setErrorMsg('Şifre en az 6 karakter olmalı.')
      return
    }
    setPhoneErr('')
    setStatus('submitting')
    setErrorMsg('')

    try {
      // 1) Supabase Auth'a kayıt ol. "Confirm email" kapalı olduğu için bu işlem
      // doğrudan bir oturum (session) döndürür - kullanıcı anında giriş yapmış olur.
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: form.email.trim().toLowerCase(),
        password: form.password.trim(),
        options: { data: { full_name: form.contactName.trim() } },
      })
      if (authError) throw new Error(authError.message === 'User already registered' ? 'Bu e-posta adresi zaten kayıtlı. Giriş yapmayı deneyin.' : authError.message)
      if (!authData.user) throw new Error('Hesap oluşturulamadı, lütfen tekrar deneyin.')

      const userId = authData.user.id
      const branchId = uid()

      // 2) Yeni şube oluştur
      const { error: branchErr } = await supabase.from('branches').insert({
        id: branchId, name: form.businessName.trim(), active: true,
      })
      if (branchErr) throw new Error('Şube oluşturulamadı: ' + branchErr.message)

      // 3) Sunucu deneme profilini ve bitiş tarihini oluşturur.
      // Burada yalnızca şube ve profil bilgilerini tamamlıyoruz.
      const { data: profile, error: profileErr } = await supabase.from('app_users')
        .update({ branch_id: branchId, permission_template_id: 'tpl_admin', full_name: form.contactName.trim() })
        .eq('id', userId)
        .select('is_trial, trial_ends_at').single()
      const end = profile?.trial_ends_at ? new Date(profile.trial_ends_at) : null
      if (profileErr || !profile?.is_trial || !end || !Number.isFinite(end.getTime())) {
        throw new Error('Deneme hesabı doğrulanamadı. Lütfen destek ekibimizle iletişime geçin.')
      }
      setTrialEndLabel(end.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric' }))

      // 4) Talep kaydı (geçmiş takibi için)
      await supabase.from('trial_requests').insert({
        id: uid(), business_name: form.businessName.trim(), contact_name: form.contactName.trim(),
        phone: form.phone.trim(), email: form.email.trim(), business_type: form.businessType || null,
        status: 'created', generated_branch_id: branchId,
      })

      // 5) Hoş geldin maili (Netlify Function üzerinden, Resend ile) - artık şifre içermiyor,
      // kullanıcı zaten kendi şifresini belirledi.
      try {
        await authenticatedNetlifyFetch('/.netlify/functions/send-trial-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: form.email.trim(), contactName: form.contactName.trim(),
            businessName: form.businessName.trim(),
          }),
        })
      } catch {
        // Mail gönderimi başarısız olsa da hesap zaten oluştu, sorun değil.
      }

      setStatus('done')
    } catch (err) {
      setErrorMsg(err.message || 'Bir şeyler ters gitti, lütfen tekrar deneyin.')
      setStatus('error')
    }
  }

  if (status === 'done') {
    return (
      <Layout>
        <main className="page trial-page">
          <section className="container trial-card">
            <span className="page-no">🎉 Hazır</span>
            <h1>Hesabınız oluşturuldu!</h1>
            <p>Ücretsiz denemeniz başladı. Denemenizin bitiş tarihi: <strong>{trialEndLabel}</strong>.</p>
            <Link to="/giris" className="btn btn-primary big">Panele Giriş Yap</Link>
          </section>
        </main>
      </Layout>
    )
  }

  return (
    <Layout>
      <main className="page trial-page">
        <div className="container trial-layout">
          <section className="trial-intro">
            <span className="page-no">Ücretsiz deneme</span>
            <h1>Müşteri Takip’i 30 gün ücretsiz deneyin.</h1>
            <p>İşletme hesabınızı açın. Görüşmeleri, randevuları ve satışları ekibinizle aynı panelde takip edin.</p>
            <ul>
              <li><Check size={19} aria-hidden="true" /> Kredi kartı gerekmez</li>
              <li><Check size={19} aria-hidden="true" /> Önceden demo planlamanız gerekmez</li>
              <li><Check size={19} aria-hidden="true" /> Başlangıç desteği dahil</li>
            </ul>
            <Link to="/giris" className="showcase-text-link">Hesabınız varsa panele giriş yapın</Link>
          </section>
          <section className="trial-card trial-form-card" aria-labelledby="trial-form-title">
            <h2 id="trial-form-title">İşletme hesabınızı oluşturun</h2>
            <form onSubmit={submit} aria-busy={status === 'submitting'}>
              <label>İşletme adı<input autoComplete="organization" value={form.businessName} onChange={(e) => set('businessName', e.target.value)} required /></label>
              <label>Ad soyad<input autoComplete="name" value={form.contactName} onChange={(e) => set('contactName', e.target.value)} required /></label>
              <label>E-posta<input type="email" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} required /></label>
              <label>Şifre (en az 6 karakter)<input type="password" autoComplete="new-password" minLength={6} value={form.password} onChange={(e) => set('password', e.target.value)} required /></label>
              <label>Telefon<input type="tel" autoComplete="tel" aria-invalid={Boolean(phoneErr)} aria-describedby={phoneErr ? 'trial-phone-error' : undefined} value={form.phone} onChange={(e) => {
                let v = e.target.value
                if (!v.startsWith('+90')) v = '+90' + v.replace(/^\+?90?/, '')
                set('phone', v)
                if (phoneErr) setPhoneErr('')
              }} required /></label>
              {phoneErr && <p id="trial-phone-error" role="alert" style={{ color: 'var(--red)', fontSize: 14, margin: 0 }}>{phoneErr}</p>}
              <label>İşletme türü (isteğe bağlı)<select value={form.businessType} onChange={(e) => set('businessType', e.target.value)}>
                <option value="">Seçiniz</option>
                {BUSINESS_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select></label>
              {status === 'error' && <p role="alert" style={{ color: 'var(--red)', fontSize: 14, margin: 0 }}>{errorMsg}</p>}
              <button className="btn btn-primary" type="submit" disabled={status === 'submitting'}>
                {status === 'submitting' ? 'Hesabınız oluşturuluyor…' : 'Ücretsiz Denemeyi Başlat'}
              </button>
              <p className="trial-form-note"><Link to="/kullanim-sartlari">Kullanım şartları</Link> · <Link to="/gizlilik-politikasi">Gizlilik politikası</Link></p>
            </form>
          </section>
        </div>
      </main>
    </Layout>
  )
}
