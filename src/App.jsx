import { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from './supabaseClient'
import { authenticatedNetlifyFetch } from './lib/netlify'
import { T } from './panel/theme'
import { ExportButtons } from './panel/ExportButtons'
import { leadsToExportRows } from './panel/exportRows'
import { FollowUpCenter } from './panel/FollowUpCenter.jsx'
import { MetaDataHealth } from './panel/MetaDataHealth.jsx'
import { EMPTY_META_HEALTH, fetchMetaHealth, fetchMetaRows, maskMetaPerformance, metaMessageBreakdown, metaPeriodHealth } from './lib/metaHealth.js'
import { activeFollowUpReminder, canManageFollowUp, fetchFollowUpRows, followUpWriteError } from './lib/followUps.js'
import { followUpConversionWriteError } from './lib/followUpConversions.js'
import { leadServiceOptions, leadServiceSelection, resolveLeadFormBranchId } from './lib/leadServices.js'
import { turkeyDateString } from './lib/booking.js'
import {
  appointmentsInPeriod, buildMessageComparison, isInReportPeriod, isMetaLead, leadWriteError, reportingDayKey,
  hasMissingSaleAmount, parseSaleAmountInput, saleAmountError,
  saleDateError, salesInPeriod, savedSaleAt, summarizeSales, turkeyDayStart,
} from './lib/salesReporting.js'
import {
  Chart, BarController, BarElement, DoughnutController, ArcElement,
  LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip
} from 'chart.js'
import {
  MessageCircle, CalendarDays, ShoppingCart, TrendingUp, Wallet,
  Home, Headphones, Users, ClipboardList, BarChart3, Megaphone, Building2,
  ShieldCheck, Settings, Plus, ChevronDown, LogOut, Flame, Search, X, Bell, Printer
} from 'lucide-react'

Chart.register(BarController, BarElement, DoughnutController, ArcElement, LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip)

const CHANNELS = ['Instagram', 'WhatsApp', 'Telefon', 'Google Ads', 'Facebook Ads', 'TikTok', 'Online Randevu', 'Organik', 'Kağıt Not']
const WAITING_APPOINTMENT_RESULT = 'Randevu alınamadı'
const LEGACY_WAITING_APPOINTMENT_RESULT = 'Randevu bekliyor'
const LEGACY_AWAITING_REPLY_RESULT = 'Cevap yazıldı, müşteriden dönüş gelmedi'
const isWaitingAppointmentResult = result => result === WAITING_APPOINTMENT_RESULT || result === LEGACY_WAITING_APPOINTMENT_RESULT
const RESULTS = [WAITING_APPOINTMENT_RESULT, 'Randevu aldı', 'Randevuya gelmedi', 'Satın almadı', LEGACY_AWAITING_REPLY_RESULT, 'Müşteri oldu']
const OPEN_RESULTS = []
const RESULT_COLOR = { [WAITING_APPOINTMENT_RESULT]: '#A87412', 'Randevu aldı': '#0F6E56', 'Randevuya gelmedi': '#A32D2D', 'Satın almadı': '#854F0B', 'Cevap yazıldı, müşteriden dönüş gelmedi': '#6B6B6B', 'Müşteri oldu': '#3B6D11' }
const RESULT_HEX = { [WAITING_APPOINTMENT_RESULT]: '#D99A22', 'Randevu aldı': '#1D9E75', 'Randevuya gelmedi': '#E24B4A', 'Satın almadı': '#EF9F27', 'Cevap yazıldı, müşteriden dönüş gelmedi': '#9CA3AF', 'Müşteri oldu': '#639922' }
const CHANNEL_HEX = { 'Instagram': '#D4537E', 'WhatsApp': '#1D9E75', 'Telefon': '#3B82F6', 'Google Ads': '#EF9F27', 'Facebook Ads': '#4267B2', 'TikTok': '#25F4EE', 'Online Randevu': '#9B59B6', 'Organik': '#7F77DD', 'Kağıt Not': '#64748B' }
const SERVICE_COLOR_PALETTE = ['#D4537E', '#378ADD', '#1D9E75', '#EF9F27', '#7F77DD', '#E24B4A', '#639922', '#854F0B']
const LATEST_ANNOUNCEMENT_ID = '2026-09-28-notes-performance-pulse'
const PRODUCT_UPDATES = [
  {
    title: 'Daha açıklayıcı görüşme notları',
    icon: '📝',
    description: 'Nokta, tek kelime veya anlamsız ifadeler artık görüşme notu olarak kabul edilmiyor.',
    detail: 'Not kabul edilmezse nedeni ve doğru bir örnek ekranda gösteriliyor. Böylece takip geçmişi ve raporlar daha güvenilir kalıyor.',
  },
  {
    title: 'Performans Nabzı',
    icon: '📊',
    description: 'Genel Bakış artık bu ayı geçen ayın aynı gün aralığıyla karşılaştırıyor.',
    detail: 'Ciro, randevu, satış ve Meta ROAS değişimleriyle birlikte öne çıkan sonuç, risk ve önerilen aksiyon gösteriliyor.',
  },
]
// E.164 formatına uygun Türkiye cep telefonu: +90 ardından 5 ile başlayan 9 hane (toplam +90 + 10 hane).
// Bu format, Meta/Google Ads gibi platformlara müşteri listesi yüklerken eşleşme oranını maksimize eder
// (boşluksuz, tire/parantez yok, ülke kodu dahil, sabit 12 karakter).
const PHONE_RE = /^\+905\d{9}$/
const BLOCKED_NOTE_TEXTS = new Set([
  'yok', 'bos', 'boş', 'notyok', 'bilgiyok', 'test', 'deneme', 'asdf', 'qwerty', 'gec', 'geç',
])

function meaningfulNoteError(value, { required = false } = {}) {
  const note = String(value || '').trim()
  if (!note) return required ? 'Görüşme notu olmadan kayıt eklenemez.' : ''

  const words = note.toLocaleLowerCase('tr-TR').match(/[\p{L}\p{N}]+/gu) || []
  const meaningfulCharacters = words.join('')
  if (meaningfulCharacters.length < 10 || words.length < 2) {
    return 'Not en az 2 kelime ve toplam 10 harf/rakam içermelidir. Örnek: WhatsApp mesajı gönderildi, dönüş bekleniyor.'
  }

  const compact = meaningfulCharacters.toLocaleLowerCase('tr-TR')
  const uniqueCharacters = new Set([...compact])
  const repeatedSameWord = words.length > 1 && new Set(words).size === 1
  if (BLOCKED_NOTE_TEXTS.has(compact) || uniqueCharacters.size < 3 || repeatedSameWord) {
    return 'Yazılan içerik anlamlı bir görüşme notu olarak kabul edilmedi. Örnek: Müşteri telefonla arandı, dönüş bekleniyor.'
  }

  return ''
}

// Ücretli bir AI servisine ihtiyaç duymadan, görüşmenin durumu ve nottaki anahtar
// ifadeler üzerinden uygulanabilir bir sonraki adım önerir. Tüm değerlendirme
// kullanıcının tarayıcısında yapılır; not hiçbir harici servise gönderilmez.
function buildLocalLeadAction({ note, result, service }) {
  const normalized = String(note || '').toLocaleLowerCase('tr-TR')
  const includesAny = words => words.some(word => normalized.includes(word))
  const serviceText = service ? `${service} hakkında ` : ''

  if (result === 'Müşteri oldu') {
    return 'Hizmet sonrasında memnuniyetini kontrol etmek için uygun bir takip tarihi belirleyin. Görüşme sonucunu yeni bir notla kaydedin.'
  }

  if (isWaitingAppointmentResult(result)) {
    return 'Telefon numarası alındı ancak randevu henüz netleşmedi. Ertesi gün kısa bir takip yapın; iki uygun gün/saat seçeneği sunup sonucu aynı kayıtta güncelleyin.'
  }

  if (includesAny(['eş', 'aile', 'izin', 'partner'])) {
    return 'Karar sürecini zorlamadan anlayışla yaklaşın; isterse birlikte değerlendirebilmeleri için kısa ve net bilgi paylaşmayı teklif edin. 3–4 gün sonrası için takip tarihi belirleyin.'
  }

  if (includesAny(['fiyat', 'pahalı', 'bütçe', 'ücret', 'maddi', 'taksit'])) {
    return 'Önce bütçe endişesini netleştirin; işletmede gerçekten mevcutsa ödeme veya alternatif hizmet seçeneklerini sade biçimde anlatın. “Hangi seçenek sizin için daha uygun olur?” diye sorarak görüşmeyi açık bırakın.'
  }

  if (includesAny(['kork', 'çekin', 'endiş', 'acı', 'tereddüt'])) {
    return `${serviceText}karar vermeden önce hangi konuda tereddüt yaşadığını sorun ve yalnızca uzman tarafından doğrulanmış bilgileri paylaşın. Baskı kurmadan kısa bir bilgilendirme görüşmesi önerin.`
  }

  if (includesAny(['yoğun', 'vakit', 'zaman', 'işi çıktı', 'iş çıktı', 'uygun değil'])) {
    return 'Uygun olmadığı zamanı anlayışla karşılayın ve iki farklı gün/saat seçeneği sunun. Seçtiği zamanı netleştirip takvime kaydedin.'
  }

  if (includesAny(['ulaşamad', 'cevap vermedi', 'dönüş yapmadı', 'yanıt vermedi'])) {
    return 'Farklı bir saat diliminde tek ve kısa bir hatırlatma mesajı gönderin. Yanıt gelmezse tekrar iletişim kurulacak tarihi nota ekleyin.'
  }

  if (includesAny(['şikayet', 'memnun değil', 'kızgın', 'sorun yaşadı'])) {
    return 'Önce yaşadığı sorunu savunmaya geçmeden dinleyin ve anladığınızı özetleyin. Çözüm için yetkili kişiye ne zaman dönüş yapılacağını net biçimde bildirin.'
  }

  if (includesAny(['düşünecek', 'düşünüyor', 'kararsız'])) {
    return 'Karar vermesi için alan tanıyın ve hangi bilginin kararını kolaylaştıracağını sorun. Belirsiz bırakmak yerine uygun bir takip günü belirleyin.'
  }

  const actionsByResult = {
    'Randevu aldı': 'Randevudan bir gün önce kısa bir teyit mesajı gönderin. Saat, konum ve hazırlık bilgilerini yalnızca gerekli olduğu ölçüde hatırlatın.',
    'Randevuya gelmedi': 'Önce gelememe nedenini yargılamadan sorun. Uygunsa iki yeni tarih seçeneği sunun ve sonucu yeni bir notla kaydedin.',
    'Satın almadı': 'Satın almama nedenini açık uçlu bir soruyla netleştirin. İtiraza uygun bilgi verdikten sonra tekrar aranacağı tarihi belirleyin.',
    'Cevap yazıldı, müşteriden dönüş gelmedi': 'Kısa ve kişisel bir hatırlatma gönderip tek bir net soru sorun. Yanıt gelmezse bir sonraki takip tarihini kaydedin.',
  }

  return actionsByResult[result] || 'Görüşmenin sonucunu netleştiren kısa bir soru sorun ve bir sonraki temas tarihini belirleyin. Yapılan işlemi yeni bir notla kaydedin.'
}
// Her sonuç kategorisi için varsayılan (şubeye özel kural bulunamazsa kullanılan) eşikler.
const DEFAULT_REMINDER_SCHEDULE = {
  [WAITING_APPOINTMENT_RESULT]: [1, 4, 10],
  'Randevu aldı': [1, 1, 1],
  'Randevuya gelmedi': [1, 4, 10],
  'Cevap yazıldı, müşteriden dönüş gelmedi': [1, 3, 7],
  'Satın almadı': [2, 7, 18],
}
const DEFAULT_COLD_AFTER = {
  [WAITING_APPOINTMENT_RESULT]: 20,
  'Randevu aldı': 1, 'Randevuya gelmedi': 30, 'Cevap yazıldı, müşteriden dönüş gelmedi': 20, 'Satın almadı': 35,
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7) }
function daysSince(dateStr) { return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000) }
function turkeyCalendarDaysSince(dateStr) {
  const anchorDay = turkeyDateString(new Date(dateStr))
  const today = turkeyDateString()
  const difference = new Date(`${today}T00:00:00Z`) - new Date(`${anchorDay}T00:00:00Z`)
  return Number.isFinite(difference) ? Math.floor(difference / 86400000) : Number.NaN
}
function lastTouch(lead) { return lead.last_note_at || lead.edited_at || lead.date }

// rule: { day_1, day_2, day_3, cold_after } — o şubeye ve sonuç kategorisine özel,
// reminder_rules tablosundan gelir. Bulunamazsa DEFAULT_* değerlerine düşer.
// noteCount: leadin MEVCUT sonuç kategorisinde, kayıt oluşturma notu HARİÇ, şu ana kadar
// eklenmiş TAKİP notu sayısı (bkz. PanelApp'teki noteCountByLeadId — ilk not sayılmaz).
// Süre, "Randevu aldı" için randevu tarihinden, diğerleri için kayıt/son temas tarihinden işler.
function staleness(lead, noteCount = 0, rule = null) {
  if (lead.followupUnavailable) return null
  return activeFollowUpReminder(lead, legacyStaleness(lead, noteCount, rule))
}
function legacyStaleness(lead, noteCount = 0, rule = null) {
  const reminderResult = isWaitingAppointmentResult(lead.result) ? WAITING_APPOINTMENT_RESULT : lead.result
  const schedule = rule ? [rule.day_1, rule.day_2, rule.day_3] : DEFAULT_REMINDER_SCHEDULE[reminderResult]
  const coldAfter = rule ? rule.cold_after : DEFAULT_COLD_AFTER[reminderResult]
  if (!schedule || lead.result === 'Müşteri oldu') return null // Müşteri oldu -> takip yok

  let anchorDate
  if (lead.result === 'Randevu aldı') {
    if (!lead.appointment_at) return null
    anchorDate = lead.appointment_at
  } else {
    // last_note_at, kayıt oluşturulduğunda zaten kayıt tarihiyle başlatılıyor ve her
    // yeni notta güncelleniyor - bu yüzden doğrudan kullanmak yeterli ve doğrudur.
    // (Önceki "noteCount === 0 ? lead.date : lastTouch(lead)" kontrolü gereksizdi ve
    // sonuç kategorisi değiştiğinde yanlışlıkla eski kayıt tarihine dönmesine sebep oluyordu.)
    anchorDate = lastTouch(lead)
  }

  // Numarası alınan fakat randevusu netleşmeyen kayıt ertesi takvim günü
  // Takip Merkezi'ne düşer; kayıt saatinin üzerinden tam 24 saat geçmesi beklenmez.
  const d = isWaitingAppointmentResult(lead.result) ? turkeyCalendarDaysSince(anchorDate) : daysSince(anchorDate)
  if (d < 0) return null // randevu henüz geçmedi

  if (coldAfter != null && d >= coldAfter) return { level: 'cold', days: d }
  if (noteCount >= schedule.length) return { level: 'cold', days: d }

  const threshold = schedule[noteCount]
  if (d < threshold) return null

  const level = noteCount === schedule.length - 1 ? 'critical' : 'warning'
  return {
    level,
    days: d,
    dueDays: Math.max(0, d - threshold),
    reminderNumber: noteCount + 1,
    totalReminders: schedule.length,
  }
}
function fmtTL(n) { return Number(n || 0).toLocaleString('tr-TR') + ' TL' }

function isInDateWindow(value, start, endExclusive) {
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date >= start && date < endExclusive
}

function relativePercentChange(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null
  if (previous === 0) return current === 0 ? 0 : null
  return Math.round(((current - previous) / Math.abs(previous)) * 100)
}

function buildPeriodPerformance(appointmentLeads, ads, periodSales) {
  const metaAds = ads.filter(ad => ad.channel === 'Meta (Otomatik)')
  const metaMessages = metaAds.reduce((sum, ad) => sum + (Number(ad.messages) || 0), 0)
  const metaSpend = metaAds.reduce((sum, ad) => sum + (Number(ad.spend) || 0), 0)
  const appointed = appointmentLeads
  const customers = periodSales || []
  const metaAppointments = appointed.filter(isMetaLead)
  const noShow = appointed.filter(lead => lead.result === 'Randevuya gelmedi')
  const salesSummary = summarizeSales(customers)

  return {
    metaMessages,
    metaSpend,
    appointments: appointed.length,
    customers: customers.length,
    revenue: salesSummary.revenue,
    avgTicket: salesSummary.avgTicket,
    metaRoas: metaSpend > 0 ? salesSummary.metaRevenue / metaSpend : null,
    appointmentRate: metaMessages > 0 ? (metaAppointments.length / metaMessages) * 100 : null,
    salesRate: appointed.length > 0 ? (customers.length / appointed.length) * 100 : null,
    noShowRate: appointed.length > 0 ? (noShow.length / appointed.length) * 100 : null,
  }
}

const inputStyle = { padding: '10px 12px', borderRadius: 10, border: `1px solid ${T.border}`, boxSizing: 'border-box', fontSize: 14, fontFamily: 'inherit', background: '#fff', color: T.text, colorScheme: 'light' }
const cardStyle = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 15, boxShadow: '0 12px 28px rgba(20,32,57,0.045)' }
const quickBtnStyle = {
  display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '9px 12px', borderRadius: 9,
  border: '1px solid rgba(237,242,250,0.12)', background: 'rgba(255,255,255,0.045)', color: T.sidebarMuted, fontSize: 12.5, cursor: 'pointer', textAlign: 'left'
}
function getPageWrapStyle(isMobile) {
  return {
    flex: 1,
    padding: isMobile ? '16px 14px 84px' : '32px 38px',
    width: '100%',
    maxWidth: 'none',
    overflowX: 'hidden',
    background: T.bg,
  }
}

const sectionGridStyle = {
  display: 'grid',
  gap: 16,
  marginBottom: 16
}
const MOBILE_BREAKPOINT = 768

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT : false
  )
  useEffect(() => {
    function onResize() { setIsMobile(window.innerWidth < MOBILE_BREAKPOINT) }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return isMobile
}

const SUSPICIOUS_IP_THRESHOLD = 3
const SUSPICIOUS_WINDOW_MS = 60 * 60 * 1000 // 1 saat

async function getClientIp() {
  try {
    const res = await fetch('https://api.ipify.org?format=json')
    const json = await res.json()
    return json.ip || null
  } catch (e) {
    return null
  }
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState('login') // login | forgot | sent
  const [resetEmail, setResetEmail] = useState('')
  const [resetErr, setResetErr] = useState('')
  const [resetLoading, setResetLoading] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setErr('')
    setLoading(true)

    // Supabase Auth ile giriş
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password: pass,
    })

    if (authError || !authData.user) {
      setLoading(false)
      setErr('E-posta veya şifre hatalı.')
      return
    }

    // app_users'dan profil ve izinleri çek
    const { data: profile } = await supabase
      .from('app_users')
      .select('*, permission_templates(*)')
      .eq('id', authData.user.id)
      .maybeSingle()

    if (!profile) {
      await supabase.auth.signOut()
      setLoading(false)
      setErr('Hesap profili bulunamadı. Yöneticinizle görüşün.')
      return
    }

    if (profile.active === false) {
      await supabase.auth.signOut()
      setLoading(false)
      setErr('Bu hesabın erişimi askıya alınmış. Yöneticinizle görüşün.')
      return
    }

    setLoading(false)
    onLogin({ ...profile, permissions: profile.permission_templates })
  }

  async function submitForgot(e) {
    e.preventDefault()
    setResetErr('')
    if (!resetEmail.trim()) return
    setResetLoading(true)
    try {
      // Supabase Auth'un kendi şifre sıfırlama sistemi
      const { error } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: 'https://musteritakip.net/giris',
      })
      if (error) {
        setResetErr('Bir sorun oluştu, lütfen daha sonra tekrar deneyin.')
      } else {
        setMode('sent')
      }
    } catch {
      setResetErr('Bir sorun oluştu, lütfen daha sonra tekrar deneyin.')
    }
    setResetLoading(false)
  }

  if (mode === 'forgot') {
    return (
      <div style={{ maxWidth: 360, margin: '4rem auto', padding: '1.5rem', fontFamily: 'system-ui, sans-serif' }}>
        <p style={{ fontSize: 18, fontWeight: 600, marginBottom: 4 }}>Şifremi unuttum</p>
        <p style={{ fontSize: 13, color: T.textSoft, marginBottom: 20 }}>E-posta adresinizi girin, şifre sıfırlama linki gönderelim.</p>
        <form onSubmit={submitForgot}>
          <input type="email" placeholder="E-posta adresiniz" value={resetEmail} onChange={e => setResetEmail(e.target.value)}
            style={{ width: '100%', marginBottom: 10, padding: 10, borderRadius: 8, border: `1px solid ${T.border}`, boxSizing: 'border-box' }} />
          {resetErr && <p style={{ fontSize: 13, color: '#c0392b', marginBottom: 10 }}>{resetErr}</p>}
          <button type="submit" disabled={resetLoading}
            style={{ width: '100%', padding: 10, borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 500 }}>
            {resetLoading ? 'Gönderiliyor...' : 'Şifre sıfırlama linki gönder'}
          </button>
        </form>
        <button onClick={() => setMode('login')} style={{ marginTop: 14, fontSize: 13, color: T.textSoft, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>
          ← Giriş ekranına dön
        </button>
      </div>
    )
  }

  if (mode === 'sent') {
    return (
      <div style={{ maxWidth: 360, margin: '4rem auto', padding: '1.5rem', fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
        <p style={{ fontSize: 18, fontWeight: 600, marginBottom: 10 }}>E-postanızı kontrol edin</p>
        <p style={{ fontSize: 13.5, color: T.textSoft, marginBottom: 20, lineHeight: 1.6 }}>
          Eğer bu e-posta adresine kayıtlı bir hesap varsa, şifre sıfırlama linki gönderildi. Gelen kutunuzu (ve spam klasörünü) kontrol edin.
        </p>
        <button onClick={() => setMode('login')} style={{ fontSize: 13, color: T.primary, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>
          ← Giriş ekranına dön
        </button>
      </div>
    )
  }

  async function signInWithGoogle() {
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: 'https://musteritakip.net/giris' },
    })
  }

  return (
    <div style={{ maxWidth: 360, margin: '4rem auto', padding: '1.5rem', fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ fontSize: 18, fontWeight: 600, marginBottom: 4 }}>Müşteri takip sistemi</p>
      <p style={{ fontSize: 13, color: T.textSoft, marginBottom: 20 }}>Giriş yapın</p>

      <button onClick={signInWithGoogle} type="button" style={{
        width: '100%', padding: 10, borderRadius: 8, border: `1px solid ${T.border}`, background: '#fff',
        color: '#1f1f1f', cursor: 'pointer', fontWeight: 500, fontSize: 14, marginBottom: 14,
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
      }}>
        <svg width="18" height="18" viewBox="0 0 18 18"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84c-.21 1.13-.85 2.09-1.81 2.73v2.27h2.92c1.71-1.57 2.69-3.88 2.69-6.64z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.27c-.81.54-1.85.86-3.04.86-2.34 0-4.32-1.58-5.03-3.71H.96v2.33C2.44 15.98 5.48 18 9 18z"/><path fill="#FBBC05" d="M3.97 10.7c-.18-.54-.28-1.11-.28-1.7s.1-1.16.28-1.7V4.97H.96A8.996 8.996 0 0 0 0 9c0 1.45.35 2.83.96 4.03l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0 5.48 0 2.44 2.02.96 4.97l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>
        Google ile giriş yap
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div style={{ flex: 1, height: 1, background: T.border }} />
        <span style={{ fontSize: 12, color: T.textFaint }}>veya</span>
        <div style={{ flex: 1, height: 1, background: T.border }} />
      </div>

      <form onSubmit={submit}>
        <input type="email" placeholder="E-posta adresiniz" value={email} onChange={e => setEmail(e.target.value)}
          style={{ width: '100%', marginBottom: 10, padding: 10, borderRadius: 8, border: `1px solid ${T.border}`, boxSizing: 'border-box' }} />
        <input type="password" placeholder="Şifre" value={pass} onChange={e => setPass(e.target.value)}
          style={{ width: '100%', marginBottom: 10, padding: 10, borderRadius: 8, border: `1px solid ${T.border}`, boxSizing: 'border-box' }} />
        {err && <p style={{ fontSize: 13, color: '#c0392b', marginBottom: 10 }}>{err}</p>}
        <button type="submit" disabled={loading}
          style={{ width: '100%', padding: 10, borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 500 }}>
          {loading ? 'Giriş yapılıyor...' : 'Giriş yap'}
        </button>
      </form>
      <button onClick={() => setMode('forgot')} style={{ marginTop: 14, fontSize: 13, color: T.textSoft, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>
        Şifremi unuttum
      </button>
      <p style={{ marginTop: 22, paddingTop: 18, borderTop: `1px solid ${T.border}`, fontSize: 13.5, color: T.textSoft, textAlign: 'center' }}>
        Hesabınız yok mu?{' '}
        <a href="/deneme" style={{ color: T.primary, fontWeight: 600, textDecoration: 'underline' }}>
          30 gün ücretsiz deneyin
        </a>
      </p>
    </div>
  )
}

const TRIAL_CONTACT_EMAIL = 'info@musteritakip.net'
const TRIAL_CONTACT_WHATSAPP = '905336153445'
const TRIAL_PRICE_TEXT = '3.500 TL + KDV / ay'

function TrialExpired({ onLogout, trialEndsAt, businessName }) {
  const endedDate = trialEndsAt ? new Date(trialEndsAt).toLocaleDateString('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' }) : null
  const waMessage = `Merhaba, ${businessName ? businessName + ' için ' : ''}Müşteri Takip ödemesini yapmak istiyorum.`
  const waUrl = `https://wa.me/${TRIAL_CONTACT_WHATSAPP}?text=${encodeURIComponent(waMessage)}`

  return (
    <div style={{ maxWidth: 440, margin: '3rem auto', padding: '2rem', fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
      <p style={{ fontSize: 40, margin: '0 0 12px' }}>⏰</p>
      <p style={{ fontSize: 19, fontWeight: 700, margin: '0 0 10px', color: T.text }}>Ücretsiz deneme süreniz doldu</p>
      <p style={{ fontSize: 14, color: T.textSoft, lineHeight: 1.6, margin: '0 0 4px' }}>
        {endedDate ? `Deneme süreniz ${endedDate} tarihinde sona erdi.` : 'Deneme süreniz sona erdi.'}
      </p>
      <p style={{ fontSize: 14, color: T.textSoft, lineHeight: 1.6, margin: '0 0 22px' }}>
        Verileriniz güvende — kullanmaya devam etmek için bizimle WhatsApp'tan iletişime geçin, size fatura ve ödeme bilgilerini ileteceğiz.
      </p>

      <div style={{ background: '#F3F0FF', border: `1px solid ${T.primary}`, borderRadius: 12, padding: '16px', marginBottom: 18 }}>
        <p style={{ fontSize: 12.5, color: T.textSoft, margin: '0 0 4px' }}>Aylık ücret</p>
        <p style={{ fontSize: 17, fontWeight: 700, color: T.text, margin: 0 }}>{TRIAL_PRICE_TEXT}</p>
      </div>

      <a href={waUrl} target="_blank" rel="noreferrer" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px',
        borderRadius: 10, background: '#1FAA6D', color: '#fff', fontWeight: 700, fontSize: 14.5,
        textDecoration: 'none', marginBottom: 12, boxSizing: 'border-box',
      }}>
        💬 WhatsApp'tan İletişime Geç
      </a>

      <a href={`mailto:${TRIAL_CONTACT_EMAIL}?subject=${encodeURIComponent('Deneme Süresi Doldu - Devam Etmek İstiyorum')}`} style={{
        display: 'block', width: '100%', padding: '12px', borderRadius: 10, background: '#fff', border: `1px solid ${T.border}`,
        color: T.text, fontWeight: 600, fontSize: 13.5, textDecoration: 'none', marginBottom: 18, boxSizing: 'border-box'
      }}>ya da e-posta gönderin</a>

      <button onClick={onLogout} style={{
        background: 'none', border: 'none', color: T.textFaint, fontSize: 13, cursor: 'pointer', textDecoration: 'underline'
      }}>Çıkış yap</button>
    </div>
  )
}

const emptyForm = { name: '', phone: '+90', channel: 'Instagram', service: '', note: '', newNote: '', result: 'Randevu aldı', saleAmount: '', saleDate: '', appointmentDate: '', appointmentTime: '' }
const DUPLICATE_APPOINTMENT_MESSAGE = 'Bu danışan için aynı hizmet, tarih ve saatte bir randevu zaten kayıtlı. Mevcut kaydı açın veya farklı bir randevu zamanı seçin.'

function normalizeLeadMatchText(value) {
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR')
}

function normalizeLeadMatchPhone(value) {
  const raw = String(value ?? '').normalize('NFKC').trim()
  if (!/^\+?[0-9\s().-]+$/.test(raw)) return ''
  const digits = raw.replace(/[^0-9]/g, '')
  return digits.match(/^(?:0090|90|0)?([2-5][0-9]{9})$/)?.[1] || ''
}

function formAppointmentValue(form, editing) {
  if (!form.appointmentDate || !form.appointmentTime) return null
  // Bir not veya sonuç değişikliği eski randevunun hassasiyetini değiştirmesin.
  if (editing?.appointment_at && form.appointmentDate === toLocalDateValue(editing.appointment_at)
    && form.appointmentTime === toLocalTimeValue(editing.appointment_at)) return editing.appointment_at
  const date = new Date(`${form.appointmentDate}T${form.appointmentTime}`)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function sameLeadAppointment(left, right) {
  if (!left?.appointment_at || !right?.appointment_at || left.branch_id !== right.branch_id) return false
  const minute = value => Math.floor(new Date(value).getTime() / 60000)
  const phone = normalizeLeadMatchPhone(left.phone)
  const name = normalizeLeadMatchText(left.name)
  return Boolean(phone && name)
    && phone === normalizeLeadMatchPhone(right.phone)
    && name === normalizeLeadMatchText(right.name)
    && normalizeLeadMatchText(left.service) === normalizeLeadMatchText(right.service)
    && minute(left.appointment_at) === minute(right.appointment_at)
}

function appointmentAwareWriteError(error, fallback = leadWriteError) {
  return error?.message === 'LEAD_APPOINTMENT_DUPLICATE' ? DUPLICATE_APPOINTMENT_MESSAGE : fallback(error)
}

function newProcessFormFromLead(lead) {
  if (!lead) return { ...emptyForm }
  return {
    ...emptyForm,
    name: lead.name || '',
    phone: lead.phone || '+90',
    channel: lead.channel || 'Instagram',
    service: lead.service || '',
  }
}

function leadFormInitialState(editing, newProcessFrom) {
  if (!editing) return newProcessFormFromLead(newProcessFrom)
  return {
    ...editing,
    newNote: '',
    saleAmount: editing.sale_amount != null ? Number(editing.sale_amount).toLocaleString('tr-TR') : '',
    saleDate: reportingDayKey(editing.sold_at) || '',
    appointmentDate: toLocalDateValue(editing.appointment_at),
    appointmentTime: toLocalTimeValue(editing.appointment_at),
  }
}

function toLocalDateValue(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function toLocalTimeValue(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = n => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function NoteHistory({ notes }) {
  if (!notes || notes.length === 0) {
    return <p style={{ fontSize: 12.5, color: T.textFaint, margin: '0 0 12px' }}>Henüz not eklenmemiş.</p>
  }
  const sorted = [...notes].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  return (
    <div style={{ marginBottom: 14 }}>
      <p style={{ fontSize: 12.5, fontWeight: 600, color: T.textSoft, margin: '0 0 8px' }}>Not geçmişi ({sorted.length})</p>
      <div style={{ maxHeight: 180, overflowY: 'auto', border: `1px solid ${T.border}`, borderRadius: 10 }}>
        {sorted.map((n, i) => (
          <div key={n.id} style={{ padding: '9px 11px', borderBottom: i < sorted.length - 1 ? `1px solid ${T.border}` : 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 2 }}>
              <span style={{ fontSize: 11, color: T.textFaint }}>{n.created_by || '—'}</span>
              <span style={{ fontSize: 11, color: T.textFaint, flexShrink: 0 }}>{new Date(n.created_at).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' })} · {new Date(n.created_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <p style={{ fontSize: 13, color: T.text, margin: 0 }}>{n.note}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

function LeadForm({ onAdd, onUpdate, onDelete, canDelete, currentUser, editing, newProcessFrom, onStartNewProcess, onCancelEdit, onSaved, services, targetBranchId, targetBranchName, isSuperAdmin, isMobile, notesForLead, existingLeads = [], onFoundExisting, canOpenExisting }) {
  const [formState, setForm] = useState(() => leadFormInitialState(editing, newProcessFrom))
  const form = { ...formState, service: leadServiceSelection(services, formState.service, Boolean(editing)) }
  const formRef = useRef(null)
  const [saved, setSaved] = useState(false)
  const [phoneErr, setPhoneErr] = useState('')
  const [noteErr, setNoteErr] = useState('')
  const [appointmentErr, setAppointmentErr] = useState('')
  const [saleAmountErr, setSaleAmountErr] = useState('')
  const saleAmountRef = useRef(null)
  const [saleDateErr, setSaleDateErr] = useState('')
  const [saveErr, setSaveErr] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [suggestedAction, setSuggestedAction] = useState('')
  const [duplicateReviewKey, setDuplicateReviewKey] = useState('')
  const approvedDuplicateKey = useRef('')

  useEffect(() => {
    setForm(leadFormInitialState(editing, newProcessFrom))
    setPhoneErr(''); setNoteErr(''); setAppointmentErr(''); setSaleAmountErr(''); setConfirmingDelete(false)
    setSaleDateErr(''); setSaveErr('')
    setSuggestedAction('')
    setDuplicateReviewKey('')
    const sourcePhone = normalizeLeadMatchPhone(newProcessFrom?.phone)
    approvedDuplicateKey.current = sourcePhone ? `${newProcessFrom.branch_id}|${sourcePhone}` : ''
  }, [editing, newProcessFrom])

  const serviceOptions = leadServiceOptions(services, form.service)
  // Bu eski sonuç yeni kayıt akışından kaldırıldı. Geçmiş veriyi bozmamak için
  // yalnızca o sonuçla kaydedilmiş mevcut bir kayıt düzenlenirken gösterilir.
  const resultOptions = RESULTS.filter(result => result !== LEGACY_AWAITING_REPLY_RESULT || editing?.result === LEGACY_AWAITING_REPLY_RESULT)
  const matchPhone = normalizeLeadMatchPhone(form.phone)
  const editingId = editing?.id
  const phoneMatches = useMemo(() => matchPhone && targetBranchId ? existingLeads.filter(lead =>
    lead.id !== editingId && lead.branch_id === targetBranchId && normalizeLeadMatchPhone(lead.phone) === matchPhone
  ) : [], [existingLeads, matchPhone, targetBranchId, editingId])
  const appointmentAt = formAppointmentValue(form, editing)
  const draftAppointment = { ...form, branch_id: targetBranchId, appointment_at: appointmentAt }
  const appointmentMatch = appointmentAt && !sameLeadAppointment(editing, draftAppointment)
    ? phoneMatches.find(lead => sameLeadAppointment(lead, draftAppointment)) : null
  const existingCandidate = appointmentMatch
    || phoneMatches.find(lead => normalizeLeadMatchText(lead.name) === normalizeLeadMatchText(form.name))
    || phoneMatches[0]
  const duplicateKey = `${targetBranchId}|${matchPhone}`
  const showExistingMatch = existingCandidate && (!editing || matchPhone !== normalizeLeadMatchPhone(editing.phone) || appointmentMatch)

  function set(k, v) { setForm(f => ({ ...f, [k]: v })) }

  function getSuggestedAction(noteText) {
    if (!noteText || !noteText.trim()) return
    setSuggestedAction(buildLocalLeadAction({ note: noteText, result: form.result, service: form.service }))
  }

  async function handleDelete() {
    if (!confirmingDelete) { setConfirmingDelete(true); return }
    await onDelete(editing.id)
  }

  async function submit(e) {
    e.preventDefault()
    if (submitting) return
    let ok = true
    // Instagram gibi kanallardan gelen ve henüz cevap alınamayan kişilerin telefon
    // numarası çoğu zaman bilinmez - bu durumda telefon zorunlu tutulmaz, ama
    // girilmişse formatı yine de doğrulanır.
    const phoneOptional = form.result === 'Cevap yazıldı, müşteriden dönüş gelmedi'
    const phoneTrimmed = String(form.phone ?? '').trim()
    const phoneIsEffectivelyEmpty = !phoneTrimmed || phoneTrimmed === '+90'
    const cleanPhone = phoneIsEffectivelyEmpty ? '' : matchPhone ? `+90${matchPhone}` : phoneTrimmed
    if (phoneOptional && phoneIsEffectivelyEmpty) {
      setPhoneErr('')
    } else if (!PHONE_RE.test(cleanPhone)) {
      setPhoneErr('Geçerli bir cep telefonu girin: +90 ile başlayıp, 5 ile devam edip, toplam 10 hane olmalı. Örnek: +905551234567')
      ok = false
    } else {
      setPhoneErr('')
    }
    // İlk kayıt açılışında henüz görüşme sonucu olmayabilir. Not bu nedenle
    // isteğe bağlıdır; ancak kullanıcı yazarsa anlamsız/kısa içerik kabul edilmez.
    const noteError = meaningfulNoteError(editing ? form.newNote : form.note)
    if (noteError) { setNoteErr(noteError); ok = false }
    else setNoteErr('')
    if (form.result === 'Randevu aldı' && !appointmentAt) { setAppointmentErr('Randevu aldı seçildiğinde tarih ve saat girilmesi zorunludur.'); ok = false }
    else setAppointmentErr('')
    const saleAmount = parseSaleAmountInput(form.saleAmount)
    const amountError = saleAmountError(form.result, saleAmount)
    setSaleAmountErr(amountError)
    if (amountError) ok = false
    const dateError = saleDateError(form.result, form.saleDate, editing)
    setSaleDateErr(dateError)
    if (dateError) ok = false
    if (!form.name.trim() || appointmentMatch) ok = false
    if (!ok) {
      if (amountError) saleAmountRef.current?.focus()
      return
    }

    // Farklı bir randevu veya tarihsiz bir süreç için bilinçli seçim gerekir.
    if (!editing && existingCandidate && approvedDuplicateKey.current !== duplicateKey) {
      setDuplicateReviewKey(duplicateKey)
      return
    }
    setDuplicateReviewKey('')

    setSubmitting(true)
    setSaveErr('')
    const savedSaleAmount = form.result === 'Müşteri oldu' ? saleAmount : null
    const soldAt = savedSaleAt(form.result, form.saleDate, editing)

    // Kayıt açılışı, randevu ve satış tarihleri birbirinden bağımsızdır.
    // Eski kayıtların tarihi korunur; randevu düzenlemesi kayıt tarihini taşımaz.
    try {
      if (editing) {
        await onUpdate({
          id: editing.id, name: form.name, phone: cleanPhone, channel: form.channel,
          service: form.service, note: form.newNote, result: form.result, sale_amount: savedSaleAmount,
          sold_at: soldAt, appointment_at: appointmentAt, edited_at: new Date().toISOString()
        }, currentUser.full_name || currentUser.email)
      } else {
        await onAdd({
          id: uid(), branch_id: targetBranchId, name: form.name, phone: cleanPhone,
          channel: form.channel, service: form.service, note: form.note, result: form.result,
          sale_amount: savedSaleAmount, sold_at: soldAt, appointment_at: appointmentAt,
          entered_by: currentUser.full_name || currentUser.email, date: new Date().toISOString()
        })
      }
      setForm(emptyForm)
      approvedDuplicateKey.current = ''
      setSaved(true)
      onSaved?.()
      setTimeout(() => setSaved(false), 2000)
    } catch (error) {
      setSaveErr(error.message || 'Kayıt kaydedilemedi. Lütfen tekrar deneyin.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <p style={{ fontWeight: 600, fontSize: 16, margin: 0 }}>{editing ? 'Kaydı düzenle' : newProcessFrom ? 'Yeni süreç başlat' : 'Yeni görüşme kaydı'}</p>
        {editing && <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {onStartNewProcess && <button type="button" onClick={() => onStartNewProcess(editing)} style={{ fontSize: 12, border: `1px solid ${T.primary}`, color: T.primary, background: '#fff', borderRadius: 7, padding: '6px 9px', cursor: 'pointer', fontWeight: 700 }}>Yeni süreç başlat</button>}
          <button type="button" onClick={onCancelEdit} style={{ fontSize: 12 }}>Vazgeç</button>
        </div>}
      </div>
      {newProcessFrom && (
        <div role="status" style={{ fontSize: 12.5, color: '#315C49', background: '#EEF8F3', border: '1px solid #B9DEC9', borderRadius: 8, padding: '10px 12px', marginBottom: 12, lineHeight: 1.55 }}>
          <strong>{newProcessFrom.name}</strong> için yeni süreç açıyorsunuz. Önceki kayıt, not, randevu ve satış tarihleri değişmeyecek. Yeni kaydın açılış tarihi bugün olacak; aşağıdaki randevu ve satış tarihleri yalnızca bu sürece ait olacak.
        </div>
      )}
      {isSuperAdmin && !editing && (
        <p style={{ fontSize: 12, color: '#1a6b3a', background: '#eaf3ec', padding: '6px 10px', borderRadius: 6, margin: '0 0 12px' }}>
          Bu kayıt <strong>{targetBranchName || 'seçili şube'}</strong> şubesine eklenecek. Farklı bir şubeye eklemek için yukarıdaki şube seçiciden değiştirin.
        </p>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 }}>
        <input placeholder="İsim soyisim" value={form.name} onChange={e => set('name', e.target.value)} style={inputStyle} />
        <div>
          <input placeholder={form.result === 'Cevap yazıldı, müşteriden dönüş gelmedi' ? '+905551234567 (isteğe bağlı)' : '+905551234567'} value={form.phone} onChange={e => {
            let v = e.target.value
            const parsed = normalizeLeadMatchPhone(v)
            if (parsed?.startsWith('5')) v = `+90${parsed}`
            else if (!v.startsWith('+90')) v = '+90' + v.replace(/^\+?90?/, '')
            set('phone', v)
            setDuplicateReviewKey('')
            setPhoneErr('')
            setSaveErr('')
          }} style={inputStyle} />
          {phoneErr && <p style={{ fontSize: 12, color: '#c0392b', margin: '4px 0 0' }}>{phoneErr}</p>}
        </div>
      </div>
      {showExistingMatch && (
        <div role="status" style={{ background: '#fff7e6', border: '1px solid #e6a817', borderRadius: 8, padding: '10px 12px', marginBottom: 10, fontSize: 13, color: '#7a5400', lineHeight: 1.5 }}>
          <strong>Bu telefonla şubede {phoneMatches.length} kayıt var.</strong> {existingCandidate.name}
          {onFoundExisting && canOpenExisting?.(existingCandidate) && <div style={{ marginTop: 8 }}><button type="button" onClick={() => onFoundExisting(existingCandidate)}
            style={{ border: '1px solid #C79432', color: '#7a5400', background: '#fff', borderRadius: 7, padding: '6px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
            Mevcut kaydı aç
          </button></div>}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 }}>
        <select value={form.channel} onChange={e => set('channel', e.target.value)} style={inputStyle}>
          {CHANNELS.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={form.result} onChange={e => {
          const result = e.target.value
          setForm(previous => ({ ...previous, result,
            appointmentDate: isWaitingAppointmentResult(result) ? '' : previous.appointmentDate,
            appointmentTime: isWaitingAppointmentResult(result) ? '' : previous.appointmentTime,
            saleDate: result === 'Müşteri oldu'
              ? previous.saleDate || (editing?.result === 'Müşteri oldu' && !editing.sold_at ? '' : turkeyDateString())
              : previous.saleDate,
          }))
          setAppointmentErr('')
          setSaleDateErr('')
          setSuggestedAction('')
          if (e.target.value !== 'Müşteri oldu') setSaleAmountErr('')
        }} style={inputStyle}>
          {resultOptions.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <select value={form.service} onChange={e => { set('service', e.target.value); setSuggestedAction('') }} style={{ ...inputStyle, width: '100%', marginBottom: 10 }}>
        {serviceOptions.length === 0 && <option value="">Hizmet listesi tanımlanmamış</option>}
        {serviceOptions.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
      </select>
      {isWaitingAppointmentResult(form.result) ? (
        <div role="status" style={{ fontSize: 12.5, color: '#854F0B', background: '#FCF3DE', border: '1px solid #EED5A6', borderRadius: 8, padding: '10px 12px', marginBottom: 10, lineHeight: 1.5 }}>
          <strong>Telefon numarası kaydedilecek; randevu henüz oluşmayacak.</strong><br />
          Kayıt yarın Takip Merkezi'ne düşer. Randevu netleştiğinde bu danışanı açıp durumu “Randevu aldı” olarak güncelleyin; tarih ve saat alanları o zaman açılır.
        </div>
      ) : (
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <input type="date" value={form.appointmentDate} onChange={e => {
              const val = e.target.value
              set('appointmentDate', val)
              if (val && form.appointmentTime) setAppointmentErr('')
            }} style={inputStyle} />
            <input type="time" value={form.appointmentTime} onChange={e => {
              const val = e.target.value
              set('appointmentTime', val)
              if (form.appointmentDate && val) setAppointmentErr('')
            }} style={inputStyle} />
          </div>
          <p style={{ fontSize: 11, color: '#888', margin: '4px 0 0' }}>
            {form.result === 'Randevu aldı'
              ? 'Randevu tarihi ve saati zorunludur.'
              : 'Randevu/görüşme tarihi — varsa girin, takvimde görünür. Kayıt açılış tarihini değiştirmez. Ciro için aşağıdaki satış tarihi kullanılır.'}
          </p>
          {appointmentErr && <p style={{ fontSize: 12, color: '#c0392b', margin: '4px 0 0' }}>{appointmentErr}</p>}
        </div>
      )}
      {form.result === 'Müşteri oldu' && (
        <div style={{ marginBottom: 10 }}>
          {hasMissingSaleAmount(editing) && <div role="status" style={{ fontSize: 12, color: '#854F0B', background: '#FCF3DE', border: '1px solid #EED5A6', borderRadius: 8, padding: '9px 11px', marginBottom: 9, lineHeight: 1.5 }}>Bu satışın tutarı eksik veya geçersiz. Kaydı güncellemek için gerçek satış tutarını girin. Sistem eski kaydı silmez veya tutar tahmin etmez.</div>}
          <label htmlFor="lead-sale-amount" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: T.text, margin: '0 0 5px' }}>Satış tutarı (TL) — zorunlu</label>
          <input id="lead-sale-amount" ref={saleAmountRef} autoFocus={hasMissingSaleAmount(editing)} placeholder="Satış tutarı (TL) — zorunlu" value={form.saleAmount} onChange={e => {
            set('saleAmount', e.target.value)
            setSaleAmountErr('')
          }} onBlur={() => {
            const amount = parseSaleAmountInput(form.saleAmount)
            if (amount != null) set('saleAmount', amount.toLocaleString('tr-TR', { maximumFractionDigits: 2 }))
          }} type="text" inputMode="decimal" aria-required="true" aria-describedby={saleAmountErr ? 'lead-sale-amount-error' : 'lead-sale-amount-help'} aria-invalid={Boolean(saleAmountErr)} style={{ ...inputStyle, width: '100%', borderColor: saleAmountErr ? '#c0392b' : undefined }} />
          <p id="lead-sale-amount-help" style={{ fontSize: 11, color: '#888', margin: '4px 0 0' }}>Boş veya 0 TL ile satış tamamlanamaz. Örnek: 15.000 veya 15.000,50 TL. Kuruş için virgül kullanın.</p>
          {saleAmountErr && <div id="lead-sale-amount-error" role="alert" style={{ fontSize: 12, color: '#a32d2d', background: '#fff1f0', border: '1px solid #f2b8b5', borderRadius: 8, padding: '9px 11px', margin: '6px 0 0', lineHeight: 1.5 }}>{saleAmountErr}</div>}
          <label htmlFor="lead-sale-date" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: T.text, margin: '12px 0 5px' }}>Satışın gerçekleştiği tarih</label>
          <input id="lead-sale-date" type="date" value={form.saleDate} max={turkeyDateString()}
            onChange={e => { set('saleDate', e.target.value); setSaleDateErr('') }}
            aria-invalid={Boolean(saleDateErr)} style={{ ...inputStyle, width: '100%', borderColor: saleDateErr ? '#c0392b' : undefined }} />
          <p style={{ fontSize: 11, color: '#888', margin: '4px 0 0' }}>Ciro bu satış gününün ayına yazılır. Randevu veya kayıt açılış tarihi kullanılmaz.</p>
          {editing?.result === 'Müşteri oldu' && !editing.sold_at && <p style={{ fontSize: 11, color: '#A66B17', margin: '5px 0 0' }}>Bu eski satışın tarihi henüz doğrulanmamış. Gerçek tarihi biliyorsanız seçin. Boş bırakırsanız eski rapor hesabı kayıt tarihiyle korunur; yalnızca not eklemek satış tarihini değiştirmez.</p>}
          {saleDateErr && <p role="alert" style={{ fontSize: 12, color: '#c0392b', margin: '4px 0 0' }}>{saleDateErr}</p>}
        </div>
      )}
      {editing ? (
        <>
          <NoteHistory notes={notesForLead} />
          <textarea placeholder="Yeni not ekle (isteğe bağlı)" value={form.newNote} onChange={e => { set('newNote', e.target.value); setNoteErr(''); setSuggestedAction('') }} rows={2}
            aria-invalid={Boolean(noteErr)}
            style={{ width: '100%', marginBottom: 4, fontFamily: 'inherit', fontSize: 14, padding: 10, border: `1px solid ${noteErr ? '#c0392b' : T.border}`, borderRadius: 8, boxSizing: 'border-box', background: T.cardSoft, color: T.text, colorScheme: 'light' }} />
          {noteErr && <div role="alert" style={{ fontSize: 12, color: '#a32d2d', background: '#fff1f0', border: '1px solid #f2b8b5', borderRadius: 8, padding: '9px 11px', margin: '0 0 8px', lineHeight: 1.5 }}><strong>Not kaydedilemedi.</strong><br />{noteErr}</div>}
          <p style={{ fontSize: 11, color: '#888', margin: '4px 0 10px' }}>Not isteğe bağlıdır; ancak yazılırsa en az 2 kelime ve 10 harf/rakam içermelidir. Geçerli bir not, “takip bekliyor” sayacını sıfırlar.</p>
          {(() => {
            // Yeni not yazılmadıysa, geçmişteki en son notu kullan - kullanıcı zaten girdiği
            // ilk notla ipucu isteyebilsin, tekrar yazmasına gerek kalmasın.
            const lastOldNote = notesForLead && notesForLead.length > 0
              ? [...notesForLead].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0].note
              : ''
            const noteToUse = form.newNote.trim() || lastOldNote
            return (
              <button type="button" disabled={!noteToUse.trim()} onClick={() => getSuggestedAction(noteToUse)} style={{
                fontSize: 12, padding: '5px 12px', borderRadius: 8, border: `1px solid ${T.primary}`, background: 'transparent',
                color: T.primary, cursor: noteToUse.trim() ? 'pointer' : 'not-allowed', fontWeight: 500, marginBottom: 10, opacity: noteToUse.trim() ? 1 : 0.5
              }}>
                💡 Önerilen Aksiyon
              </button>
            )
          })()}
        </>
      ) : (
        <>
          <textarea placeholder="İlk kayıt notu (isteğe bağlı)" value={form.note} onChange={e => { set('note', e.target.value); setNoteErr(''); setSuggestedAction('') }} rows={2}
            aria-invalid={Boolean(noteErr)}
            style={{ width: '100%', marginBottom: 4, fontFamily: 'inherit', fontSize: 14, padding: 10, border: `1px solid ${noteErr ? '#c0392b' : T.border}`, borderRadius: 8, boxSizing: 'border-box', background: T.cardSoft, color: T.text, colorScheme: 'light' }} />
          {noteErr && <div role="alert" style={{ fontSize: 12, color: '#a32d2d', background: '#fff1f0', border: '1px solid #f2b8b5', borderRadius: 8, padding: '9px 11px', margin: '0 0 10px', lineHeight: 1.5 }}><strong>Not kaydedilemedi.</strong><br />{noteErr}</div>}
          {!noteErr && <p style={{ fontSize: 11, color: '#888', margin: '0 0 10px' }}>İlk kayıtta not zorunlu değildir. Not yazarsanız en az 2 kelime ve 10 harf/rakamla açıklayın; randevu sonucunu daha sonra kayda ekleyebilirsiniz.</p>}
          <button type="button" disabled={!form.note.trim()} onClick={() => getSuggestedAction(form.note)} style={{
            fontSize: 12, padding: '5px 12px', borderRadius: 8, border: `1px solid ${T.primary}`, background: 'transparent',
            color: T.primary, cursor: form.note.trim() ? 'pointer' : 'not-allowed', fontWeight: 500, marginBottom: 10, opacity: form.note.trim() ? 1 : 0.5
          }}>
            💡 Önerilen Aksiyon
          </button>
        </>
      )}
      {suggestedAction && (
        <div style={{ background: T.primaryLight || 'rgba(124,92,255,.1)', border: `1px solid ${T.primary}`, borderRadius: 8, padding: '10px 12px', marginBottom: 10, fontSize: 13, color: T.text, lineHeight: 1.5 }}>
          <strong style={{ color: T.primary }}>💡 Önerilen aksiyon:</strong> {suggestedAction}
        </div>
      )}
      {!editing && duplicateReviewKey && duplicateReviewKey === duplicateKey && existingCandidate && !appointmentMatch && (
        <div style={{ background: '#fff7e6', border: '1px solid #e6a817', borderRadius: 8, padding: '10px 12px', marginBottom: 10, fontSize: 13, color: '#7a5400', lineHeight: 1.5 }}>
          <div>Bu telefon numarası zaten kayıtlı. Gerçekten yeni bir görüşme veya randevuysa ayrı bir süreç başlatın.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 9 }}>
            <button type="button" onClick={() => {
              approvedDuplicateKey.current = duplicateKey
              formRef.current?.requestSubmit()
            }} style={{ border: 'none', color: '#fff', background: T.primary, borderRadius: 7, padding: '6px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>Yeni süreç başlat</button>
          </div>
        </div>
      )}
      {appointmentMatch && <div role="alert" style={{ fontSize: 12, color: '#a32d2d', background: '#fff1f0', border: '1px solid #f2b8b5', borderRadius: 8, padding: '9px 11px', marginBottom: 10 }}>{DUPLICATE_APPOINTMENT_MESSAGE}</div>}
      {saveErr && <div role="alert" style={{ fontSize: 12, color: '#a32d2d', background: '#fff1f0', border: '1px solid #f2b8b5', borderRadius: 8, padding: '9px 11px', marginBottom: 10 }}>{saveErr}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
        <button type="submit" disabled={submitting} style={{ padding: '8px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 500 }}>
          {submitting ? 'Kaydediliyor...' : (editing ? 'Güncelle' : 'Kaydet')}
        </button>
        {editing && canDelete && (
          <button type="button" onClick={handleDelete} style={{
            padding: '8px 16px', borderRadius: 8, border: '1px solid #c0392b',
            background: confirmingDelete ? '#c0392b' : '#fff', color: confirmingDelete ? '#fff' : '#c0392b',
            cursor: 'pointer', fontWeight: 500
          }}>
            {confirmingDelete ? 'Emin misin? Tekrar tıkla' : 'Kaydı sil'}
          </button>
        )}
        {saved && <span style={{ fontSize: 13, color: '#2e7d32' }}>{editing ? 'Güncellendi' : 'Kaydedildi'}</span>}
      </div>
    </form>
  )
}

const STAT_COLOR_MAP = {
  violet: { solid: T.primary, soft: T.primaryLight },
  blue: { solid: T.blue, soft: T.blueBg },
  green: { solid: T.green, soft: T.greenBg },
  amber: { solid: T.orange, soft: T.orangeBg },
  purple: { solid: '#9333EA', soft: 'rgba(147,51,234,0.1)' },
}

function StatCard({ icon, label, value, color = 'violet', trend, trendLabel, subtitle }) {
  const c = STAT_COLOR_MAP[color] || STAT_COLOR_MAP.violet
  return (
    <div style={{ ...cardStyle, padding: '18px 18px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{
          width: 44, height: 44, borderRadius: '50%', background: c.solid, color: '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
        }}>{icon}</span>
        <div style={{ minWidth: 0 }}>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: '0 0 2px', fontWeight: 500 }}>{label}</p>
          <p style={{ fontSize: 22, fontWeight: 700, margin: 0, color: T.text, lineHeight: 1.15 }}>{value}</p>
          {subtitle && (
            <p style={{ fontSize: 11, margin: '3px 0 0', color: T.textFaint }}>{subtitle}</p>
          )}
          {trend != null && (
            <p style={{ fontSize: 11.5, margin: '3px 0 0', color: T.green, fontWeight: 600 }}>
              ↗ {trend}{trendLabel ? <span style={{ color: T.textFaint, fontWeight: 500 }}> · {trendLabel}</span> : null}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function PerformancePulse({ comparison, isMobile }) {
  const statusStyles = {
    positive: { label: 'İyiye gidiyor', color: T.green, background: T.greenBg },
    warning: { label: 'Dikkat gerekli', color: T.red, background: T.redBg },
    neutral: { label: 'Dengeli ilerliyor', color: T.orange, background: T.orangeBg },
    waiting: { label: 'Karşılaştırma oluşuyor', color: T.textSoft, background: T.cardSoft },
  }
  const status = statusStyles[comparison.status] || statusStyles.neutral

  return (
    <section style={{ ...cardStyle, padding: isMobile ? 15 : 20, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', flexDirection: isMobile ? 'column' : 'row', gap: 10, marginBottom: 16 }}>
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0, color: T.text }}>Performans Nabzı</h2>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: '4px 0 0' }}>
            {comparison.currentLabel} ile {comparison.previousLabel} karşılaştırması · aynı gün aralığı
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {comparison.forecast && (
            <span style={{ padding: '6px 9px', borderRadius: 999, background: T.blueBg, color: T.blue, fontSize: 11.5, fontWeight: 700 }}>
              Ay sonu ciro tahmini: {comparison.forecast}
            </span>
          )}
          <span style={{ padding: '6px 9px', borderRadius: 999, background: status.background, color: status.color, fontSize: 11.5, fontWeight: 750 }}>
            {status.label}
          </span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : `repeat(${Math.min(comparison.metrics.length, 4)}, minmax(0, 1fr))`, gap: 10, marginBottom: 14 }}>
        {comparison.metrics.map(metric => {
          const isPositive = metric.delta != null && metric.delta > 0
          const isNegative = metric.delta != null && metric.delta < 0
          const deltaColor = isPositive ? T.green : isNegative ? T.red : T.textFaint
          const deltaText = metric.delta == null
            ? (metric.isNew ? 'Yeni' : '—')
            : metric.delta > 0
              ? `+%${metric.delta}`
              : metric.delta < 0
                ? `-%${Math.abs(metric.delta)}`
                : '%0'

          return (
            <div key={metric.label} style={{ padding: '12px 13px', borderRadius: 12, border: `1px solid ${T.border}`, background: '#FCFCFD', minWidth: 0 }}>
              <p style={{ fontSize: 11.5, color: T.textSoft, fontWeight: 700, margin: '0 0 5px' }}>{metric.label}</p>
              <p style={{ fontSize: isMobile ? 18 : 21, color: T.text, fontWeight: 850, margin: 0, lineHeight: 1.15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{metric.current}</p>
              <p style={{ fontSize: 10.5, color: T.textFaint, margin: '5px 0 0' }}>
                Önceki: {metric.previous}
                <span style={{ marginLeft: 6, color: deltaColor, fontWeight: 750 }}>{deltaText}</span>
              </p>
            </div>
          )
        })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {[
          { label: 'ÖNE ÇIKAN', text: comparison.gain, color: T.green, bg: T.greenBg },
          { label: 'RİSK', text: comparison.risk, color: comparison.riskLevel === 'warning' ? T.red : T.orange, bg: comparison.riskLevel === 'warning' ? T.redBg : T.orangeBg },
          { label: 'ÖNERİLEN AKSİYON', text: comparison.action, color: T.blue, bg: T.blueBg },
        ].map(item => (
          <div key={item.label} style={{ borderRadius: 11, padding: '11px 12px', background: item.bg, minWidth: 0 }}>
            <p style={{ fontSize: 10, letterSpacing: '0.06em', color: item.color, fontWeight: 800, margin: '0 0 4px' }}>{item.label}</p>
            <p style={{ fontSize: 12.5, lineHeight: 1.45, color: T.text, fontWeight: 600, margin: 0 }}>{item.text}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

function ProductUpdatesModal({ onRemindLater, onAcknowledge, isMobile }) {
  return (
    <div role="presentation" style={{
      position: 'fixed', inset: 0, zIndex: 120, display: 'grid', placeItems: 'center',
      padding: isMobile ? 14 : 24, background: 'rgba(10, 18, 35, 0.58)', backdropFilter: 'blur(5px)'
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="product-updates-title" style={{
        width: '100%', maxWidth: 610, maxHeight: 'calc(100vh - 28px)', overflowY: 'auto',
        borderRadius: isMobile ? 18 : 22, background: T.card, border: `1px solid ${T.border}`,
        boxShadow: '0 28px 80px rgba(10,18,35,.28)'
      }}>
        <div style={{
          position: 'relative', overflow: 'hidden', padding: isMobile ? '22px 20px 20px' : '28px 30px 24px',
          background: 'linear-gradient(135deg, #17233D 0%, #3B347A 58%, #6F61D9 100%)', color: '#fff'
        }}>
          <button type="button" onClick={onRemindLater} aria-label="Duyuruyu kapat" style={{
            position: 'absolute', top: 14, right: 14, width: 34, height: 34, borderRadius: 10,
            border: '1px solid rgba(255,255,255,.2)', background: 'rgba(255,255,255,.1)', color: '#fff',
            display: 'grid', placeItems: 'center', cursor: 'pointer'
          }}><X size={18} /></button>
          <span style={{ display: 'inline-flex', padding: '5px 9px', borderRadius: 999, background: 'rgba(255,255,255,.14)', fontSize: 10.5, fontWeight: 800, letterSpacing: '.06em' }}>YENİ GÜNCELLEME</span>
          <h2 id="product-updates-title" style={{ fontSize: isMobile ? 24 : 29, margin: '12px 42px 5px 0', lineHeight: 1.15 }}>Müşteri Takip daha güçlü</h2>
          <p style={{ margin: 0, color: 'rgba(255,255,255,.78)', fontSize: 13, lineHeight: 1.5 }}>Son iki yenilik, daha düzenli kayıt ve daha net performans takibi sağlıyor.</p>
        </div>

        <div style={{ padding: isMobile ? 16 : 24 }}>
          <div style={{ display: 'grid', gap: 11 }}>
            {PRODUCT_UPDATES.map((update, index) => (
              <article key={update.title} style={{ display: 'grid', gridTemplateColumns: '42px minmax(0, 1fr)', gap: 12, padding: isMobile ? 14 : 16, borderRadius: 14, border: `1px solid ${T.border}`, background: index === 0 ? '#FCFBFF' : '#F8FBFF' }}>
                <span aria-hidden="true" style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: index === 0 ? T.primaryLight : T.blueBg, fontSize: 20 }}>{update.icon}</span>
                <div>
                  <h3 style={{ color: T.text, fontSize: 14.5, margin: '0 0 4px', fontWeight: 800 }}>{update.title}</h3>
                  <p style={{ color: T.text, fontSize: 12.5, lineHeight: 1.5, margin: '0 0 5px', fontWeight: 650 }}>{update.description}</p>
                  <p style={{ color: T.textSoft, fontSize: 11.8, lineHeight: 1.5, margin: 0 }}>{update.detail}</p>
                </div>
              </article>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', flexDirection: isMobile ? 'column-reverse' : 'row', gap: 9, marginTop: 18 }}>
            <button type="button" onClick={onRemindLater} style={{ padding: '10px 15px', borderRadius: 10, border: `1px solid ${T.border}`, background: '#fff', color: T.textSoft, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>Daha sonra hatırlat</button>
            <button type="button" onClick={onAcknowledge} style={{ padding: '10px 17px', borderRadius: 10, border: 'none', background: T.primary, color: '#fff', fontSize: 12.5, fontWeight: 800, cursor: 'pointer', boxShadow: '0 8px 20px rgba(111,97,217,.24)' }}>Okudum, devam et</button>
          </div>
        </div>
      </section>
    </div>
  )
}

const MONTH_NAMES = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const WEEKDAY_NAMES = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']

function dateKey(d) {
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// Randevu kaydındaki mevcut sonuç alanından, takvimde okunması kolay bir durum üretir.
// Yeni bir veritabanı alanı gerektirmez; gelecek randevular ve sonuç bekleyen geçmiş
// randevular otomatik ayrışır.
const APPOINTMENT_STATUS = {
  waiting_appointment: { label: 'Randevu alınamadı', shortLabel: 'Randevu alınamadı', color: '#A87412', bg: '#FCF3DE' },
  upcoming: { label: 'Yaklaşan', shortLabel: 'Yaklaşan', color: '#6F61D9', bg: '#EEECFF' },
  needs_result: { label: 'Sonuç girilmeli', shortLabel: 'Sonuç bekliyor', color: '#A87412', bg: '#FCF3DE' },
  customer: { label: 'Müşteri oldu', shortLabel: 'Müşteri oldu', color: '#147561', bg: '#E8F4EF' },
  no_show: { label: 'Randevuya gelmedi', shortLabel: 'Gelmedi', color: '#BF4B4B', bg: '#FBEAEA' },
  not_bought: { label: 'Satın almadı', shortLabel: 'Satın almadı', color: '#A87412', bg: '#FCF3DE' },
  awaiting_reply: { label: 'Dönüş bekliyor', shortLabel: 'Dönüş bekliyor', color: '#64748B', bg: '#EEF1F5' },
}

function getAppointmentStatus(lead) {
  if (isWaitingAppointmentResult(lead.result)) return 'waiting_appointment'
  if (lead.result === 'Müşteri oldu') return 'customer'
  if (lead.result === 'Randevuya gelmedi') return 'no_show'
  if (lead.result === 'Satın almadı') return 'not_bought'
  if (lead.result === 'Cevap yazıldı, müşteriden dönüş gelmedi') return 'awaiting_reply'

  const appointmentTime = new Date(lead.appointment_at).getTime()
  if (Number.isFinite(appointmentTime) && appointmentTime > Date.now()) return 'upcoming'
  return 'needs_result'
}

function AppointmentStatusBadge({ status, compact = false }) {
  const item = APPOINTMENT_STATUS[status]
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap', borderRadius: 99,
      padding: compact ? '3px 7px' : '4px 9px', background: item.bg, color: item.color,
      fontSize: compact ? 10.5 : 11.5, fontWeight: 700,
    }}>
      {compact ? item.shortLabel : item.label}
    </span>
  )
}

const APPOINTMENT_OUTCOMES = [
  ['Randevuya gelmedi', 'Gelmedi'],
  ['Satın almadı', 'Geldi, satın almadı'],
  ['Müşteri oldu', 'Müşteri oldu'],
]
const APPOINTMENT_RESULT_CHANGED = 'Randevunun zamanı veya sonucu değişmiş olabilir. Sayfayı yenileyip güncel kaydı kontrol edin.'

function canRecordAppointmentResult(lead, now = Date.now()) {
  if (lead?.result !== 'Randevu aldı' || !lead.appointment_at) return false
  const time = new Date(lead.appointment_at).getTime()
  return Number.isFinite(time) && time <= now
}

function appointmentResultFields({ result, amount, saleDate }) {
  if (!APPOINTMENT_OUTCOMES.some(([value]) => value === result)) {
    throw new Error('Randevu sonucunu seçin.')
  }
  const saleAmount = result === 'Müşteri oldu' ? parseSaleAmountInput(amount) : null
  const error = saleAmountError(result, saleAmount) || saleDateError(result, saleDate)
  if (error) throw new Error(error)
  return { result, sale_amount: saleAmount, sold_at: savedSaleAt(result, saleDate) }
}

function AppointmentResultEditor({ lead, isMobile, onCancel, onSave }) {
  const [result, setResult] = useState('')
  const [amount, setAmount] = useState('')
  const [saleDate, setSaleDate] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)
  const isSale = result === 'Müşteri oldu'
  const fieldStyle = { ...inputStyle, display: 'block', width: '100%', minWidth: 0, marginTop: 4 }
  const buttonStyle = { padding: '8px 12px', borderRadius: 8, fontSize: 13, fontWeight: 700 }

  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setSaving(true)
    setError('')
    try {
      await onSave(lead, { result, amount, saleDate })
    } catch (saveError) {
      setError(saveError.message || 'Sonuç kaydedilemedi. Lütfen tekrar deneyin.')
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-label={`${lead.name} — randevu sonucu`}
      style={{ background: T.primaryLight, borderRadius: 10, margin: '0 0 10px', padding: 12, fontSize: 13 }}>
      <label style={{ display: 'block', fontWeight: 700 }}>
        Randevu sonucu
        <select required autoFocus value={result} disabled={saving || undefined} onChange={event => { setResult(event.target.value); setError('') }}
          style={fieldStyle}>
          <option value="">Sonuç seçin</option>
          {APPOINTMENT_OUTCOMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {isSale && (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginTop: 10 }}>
          <label style={{ fontWeight: 700 }}>
            Satış tutarı (TL)
            <input required inputMode="decimal" placeholder="Örn. 15.000,50" value={amount} disabled={saving || undefined}
              onChange={event => { setAmount(event.target.value); setError('') }} style={fieldStyle} />
          </label>
          <label style={{ fontWeight: 700 }}>
            Satışın gerçekleştiği tarih
            <input required type="date" max={turkeyDateString()} value={saleDate} disabled={saving || undefined}
              onChange={event => { setSaleDate(event.target.value); setError('') }} style={fieldStyle} />
          </label>
        </div>
      )}
      {error && <p role="alert" style={{ color: '#A52A2A', margin: '8px 0 0' }}>{error}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        <button type="submit" disabled={saving}
          style={{ ...buttonStyle, border: `1px solid ${T.primary}`, background: T.primary, color: '#fff' }}>
          {saving ? 'Kaydediliyor…' : 'Sonucu kaydet'}
        </button>
        <button type="button" disabled={saving} onClick={onCancel}
          style={{ ...buttonStyle, border: `1px solid ${T.border}`, background: '#fff', color: T.text }}>
          Vazgeç
        </button>
      </div>
    </form>
  )
}

function AppointmentCalendar({ leads, canSeePhone, currentUserName, isStaff, showBranch, branchNameFn, isMobile, canEditLead, onSaveResult }) {
  const [viewDate, setViewDate] = useState(new Date())
  const [selectedDay, setSelectedDay] = useState(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [resultLead, setResultLead] = useState(null)
  const [resultNotice, setResultNotice] = useState('')

  const scopedLeads = useMemo(() =>
    leads.filter(l => l.appointment_at),
    [leads, currentUserName, isStaff])

  const leadsByDay = useMemo(() => {
    const map = {}
    scopedLeads.forEach(l => {
      const key = dateKey(new Date(l.appointment_at))
      if (!map[key]) map[key] = []
      map[key].push(l)
    })
    Object.values(map).forEach(arr => arr.sort((a, b) => new Date(a.appointment_at) - new Date(b.appointment_at)))
    return map
  }, [scopedLeads])

  const year = viewDate.getFullYear()
  const month = viewDate.getMonth()
  const firstOfMonth = new Date(year, month, 1)
  const startOffset = (firstOfMonth.getDay() + 6) % 7 // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const todayKey = dateKey(new Date())

  const cells = []
  for (let i = 0; i < startOffset; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)

  function clearResultEditor() {
    setResultLead(null)
    setResultNotice('')
  }
  function changeMonth(delta) {
    setViewDate(new Date(year, month + delta, 1))
    setSelectedDay(null)
    clearResultEditor()
  }
  function jumpToYear(y) {
    setViewDate(new Date(Number(y), month, 1))
    setSelectedDay(null)
    clearResultEditor()
  }
  function jumpToMonth(m) {
    setViewDate(new Date(year, Number(m), 1))
    setSelectedDay(null)
    clearResultEditor()
  }
  async function saveResult(lead, values) {
    await onSaveResult(lead, values)
    setResultLead(previous => previous === lead ? null : previous)
    const label = APPOINTMENT_OUTCOMES.find(([value]) => value === values.result)?.[1]
    setResultNotice(`${lead.name} — sonuç kaydedildi: ${label}.`)
  }

  const yearOptions = []
  for (let y = 2010; y <= new Date().getFullYear() + 10; y++) yearOptions.push(y)

  const selectedKey = selectedDay ? dateKey(new Date(year, month, selectedDay)) : null
  const selectedLeads = selectedKey ? (leadsByDay[selectedKey] || []) : []
  const selectedStatusCounts = selectedLeads.reduce((counts, lead) => {
    const status = getAppointmentStatus(lead)
    counts[status] = (counts[status] || 0) + 1
    return counts
  }, {})
  const filteredSelectedLeads = statusFilter === 'all'
    ? selectedLeads
    : selectedLeads.filter(lead => getAppointmentStatus(lead) === statusFilter)
  const statusFilters = [
    ['all', 'Tümü'],
    ['needs_result', 'Sonuç bekliyor'],
    ['upcoming', 'Yaklaşan'],
    ['customer', 'Müşteri oldu'],
    ['no_show', 'Gelmedi'],
    ['not_bought', 'Satın almadı'],
  ]

  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: isMobile ? '1rem 0.75rem' : '1.25rem', marginBottom: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 8 }}>
        <button type="button" onClick={() => changeMonth(-1)} style={{ padding: '4px 10px', borderRadius: 8 }}>‹</button>
        <div style={{ display: 'flex', gap: isMobile ? 5 : 8 }}>
          <select value={month} onChange={e => jumpToMonth(e.target.value)} style={{ padding: isMobile ? '6px 4px' : '6px 8px', borderRadius: 8, border: `1px solid ${T.border}`, fontSize: isMobile ? 12.5 : 14, fontWeight: 600, minWidth: 0 }}>
            {MONTH_NAMES.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
          <select value={year} onChange={e => jumpToYear(e.target.value)} style={{ padding: isMobile ? '6px 4px' : '6px 8px', borderRadius: 8, border: `1px solid ${T.border}`, fontSize: isMobile ? 12.5 : 14, fontWeight: 600, minWidth: 0 }}>
            {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <button type="button" onClick={() => changeMonth(1)} style={{ padding: '4px 10px', borderRadius: 8 }}>›</button>
      </div>
      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 14 }}>
        {statusFilters.map(([value, label]) => {
          const active = statusFilter === value
          const config = value === 'all' ? null : APPOINTMENT_STATUS[value]
          return (
            <button key={value} type="button" onClick={() => { setStatusFilter(value); if (value !== statusFilter) clearResultEditor() }} style={{
              display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 99, padding: isMobile ? '5px 8px' : '6px 10px',
              border: active ? `1px solid ${config?.color || T.primary}` : `1px solid ${T.border}`,
              background: active ? (config?.bg || T.primaryLight) : '#fff', color: active ? (config?.color || T.primary) : T.textSoft,
              fontSize: isMobile ? 10.5 : 11.5, fontWeight: 700, cursor: 'pointer',
            }}>
              {config && <span style={{ width: 6, height: 6, borderRadius: '50%', background: config.color }} />}
              {label}
            </button>
          )
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: isMobile ? 3 : 4, marginBottom: 6 }}>
        {WEEKDAY_NAMES.map(w => <div key={w} style={{ textAlign: 'center', fontSize: isMobile ? 10 : 11, color: '#888', fontWeight: 600 }}>{w}</div>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: isMobile ? 3 : 4 }}>
        {cells.map((d, i) => {
          if (d === null) return <div key={'e' + i} />
          const key = dateKey(new Date(year, month, d))
          const dayLeads = leadsByDay[key] || []
          const dayStatusCounts = dayLeads.reduce((counts, lead) => {
            const status = getAppointmentStatus(lead)
            counts[status] = (counts[status] || 0) + 1
            return counts
          }, {})
          const isToday = key === todayKey
          const isSelected = key === selectedKey
          return (
            <button key={d} type="button" onClick={() => { setSelectedDay(d); if (d !== selectedDay) clearResultEditor() }}
              style={{
                position: 'relative', padding: isMobile ? '5px 2px' : '8px 4px', minHeight: isMobile ? 36 : 44, borderRadius: 8, textAlign: 'left',
                background: isSelected ? T.primary : (isToday ? T.primaryLight : '#fff'),
                color: isSelected ? '#fff' : '#222',
                border: isToday && !isSelected ? `1px solid ${T.primary}` : `1px solid ${T.border}`,
                cursor: 'pointer', fontSize: isMobile ? 12 : 13
              }}>
              <span>{d}</span>
              {dayLeads.length > 0 && (
                <>
                  <span style={{
                    display: 'block', marginTop: 4, fontSize: isMobile ? 9 : 10, fontWeight: 700,
                    color: isSelected ? '#fff' : T.primary
                  }}>
                    {isMobile ? dayLeads.length : `${dayLeads.length} randevu`}
                  </span>
                  <span style={{ display: 'flex', gap: 3, marginTop: 4 }}>
                    {Object.entries(dayStatusCounts).slice(0, 4).map(([status, count]) => (
                      <i key={status} title={`${APPOINTMENT_STATUS[status].label}: ${count}`} style={{
                        display: 'block', width: isMobile ? 4 : 5, height: isMobile ? 4 : 5, borderRadius: '50%',
                        background: isSelected ? 'rgba(255,255,255,0.9)' : APPOINTMENT_STATUS[status].color,
                      }} />
                    ))}
                  </span>
                </>
              )}
            </button>
          )
        })}
      </div>

      {selectedDay && (
        <div style={{ marginTop: 16, borderTop: '1px solid #eee', paddingTop: 14 }}>
          <p style={{ fontWeight: 700, fontSize: 15, margin: '0 0 10px', color: T.text }}>
            {selectedDay} {MONTH_NAMES[month]} {year} — {selectedLeads.length} randevu
          </p>
          <div role="status" style={resultNotice ? { padding: '8px 10px', marginBottom: 10, borderRadius: 8, fontSize: 13, background: '#E8F4EF', color: '#147561' } : undefined}>
            {resultNotice}
          </div>
          {selectedLeads.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {Object.entries(selectedStatusCounts).map(([status, count]) => (
                <span key={status} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px', borderRadius: 99, background: APPOINTMENT_STATUS[status].bg, color: APPOINTMENT_STATUS[status].color, fontSize: 11, fontWeight: 700 }}>
                  <span style={{ width: 6, height: 6, borderRadius: '50%', background: APPOINTMENT_STATUS[status].color }} />
                  {count} {APPOINTMENT_STATUS[status].shortLabel.toLocaleLowerCase('tr-TR')}
                </span>
              ))}
            </div>
          )}
          {selectedLeads.length === 0 ? (
            <p style={{ fontSize: 13, color: '#888' }}>Bu günde randevu yok.</p>
          ) : filteredSelectedLeads.length === 0 ? (
            <p style={{ fontSize: 13, color: T.textSoft }}>Bu filtreye uygun randevu yok.</p>
          ) : filteredSelectedLeads.map(lead => {
            const status = getAppointmentStatus(lead)
            const canRecord = canRecordAppointmentResult(lead) && canEditLead(lead)
            const editingResult = canRecord && resultLead?.id === lead.id
            const quickAction = canRecord && (
              <button type="button" aria-label={`${lead.name} — Sonuç gir`} aria-expanded={editingResult}
                onClick={() => { setResultNotice(''); setResultLead(editingResult ? null : lead) }}
                style={{ padding: '7px 10px', borderRadius: 8, border: `1px solid ${T.primary}`, color: T.primary, background: editingResult ? T.primaryLight : '#fff', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer' }}>
                Sonuç gir
              </button>
            )
            return (
              <div key={lead.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                {isMobile ? (
                  <div style={{ padding: '9px 0', fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{lead.name}</span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: T.primary, flexShrink: 0 }}>
                        {new Date(lead.appointment_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p style={{ margin: '3px 0 0', fontSize: 12, color: T.textSoft }}>
                      {canSeePhone ? lead.phone : '••• gizli'}{showBranch && ` · ${branchNameFn(lead.branch_id)}`} · {lead.service}
                    </p>
                    <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <AppointmentStatusBadge status={status} compact />
                      {quickAction}
                    </div>
                    {lead.note && <p style={{ margin: '2px 0 0', fontSize: 12, color: T.textFaint }}>{lead.note.slice(0, 40)}</p>}
                  </div>
                ) : (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '8px 0', fontSize: 13 }}>
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      <span style={{ fontWeight: 600 }}>{lead.name}</span>
                      <span style={{ color: T.textSoft, marginLeft: 8 }}>{canSeePhone ? lead.phone : '••• gizli'}</span>
                      {showBranch && <span style={{ color: T.textSoft, marginLeft: 8, fontSize: 12 }}>· {branchNameFn(lead.branch_id)}</span>}
                      <span style={{ color: T.textSoft, marginLeft: 8, fontSize: 12 }}>· {lead.service}</span>
                      {lead.note && <span style={{ color: T.textFaint, marginLeft: 8, fontSize: 12 }}>· {lead.note.slice(0, 40)}</span>}
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <AppointmentStatusBadge status={status} />
                      <span style={{ fontSize: 13, fontWeight: 700, color: T.primary }}>
                        {new Date(lead.appointment_at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {quickAction}
                    </span>
                  </div>
                )}
                {editingResult && <AppointmentResultEditor lead={resultLead} isMobile={isMobile} onCancel={() => setResultLead(null)} onSave={saveResult} />}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function StaleAlerts({ leads, canSeePhone, currentUserName, isStaff, noteCountMap, ruleMap, onViewAll }) {
  const stale = useMemo(() =>
    leads
      .map(l => ({ lead: l, s: staleness(l, noteCountMap[l.id] || 0, ruleMap ? ruleMap[`${l.branch_id}__${l.result}`] : null) }))
      .filter(x => x.s && x.s.level !== 'cold')
      .sort((a, b) => b.s.days - a.s.days),
    [leads, currentUserName, isStaff, noteCountMap, ruleMap])

  if (stale.length === 0) return null

  return (
    <div style={{ ...cardStyle, padding: '14px 16px', marginBottom: 18, borderColor: '#F3C4C0', background: 'linear-gradient(105deg, #FFF5F3, #FFFDFC)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 10 }}>
        <div>
          <p style={{ fontWeight: 800, fontSize: 15, margin: 0, color: '#B83B34' }}>Takip bekleyen {stale.length} danışan</p>
          <p style={{ color: T.textSoft, fontSize: 12, margin: '3px 0 0' }}>Öncelikli üç takip aşağıda. Diğerlerini Takip Merkezi ekranından yönetebilirsin.</p>
        </div>
        <button type="button" onClick={onViewAll} style={{ border: '1px solid #E8AAA4', background: '#fff', color: '#B83B34', borderRadius: 9, padding: '8px 11px', fontSize: 12, fontWeight: 750, cursor: 'pointer' }}>
          Tüm takipleri aç →
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
        {stale.slice(0, 3).map(({ lead, s }) => (
          <div key={lead.id} style={{ padding: '9px 10px', background: '#fff', border: '1px solid rgba(232,170,164,.6)', borderRadius: 9, minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
              <span style={{ color: T.text, fontSize: 13, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lead.name}</span>
              <span style={{ color: s.level === 'critical' ? '#C2413B' : '#A87412', fontSize: 11.5, fontWeight: 750, whiteSpace: 'nowrap' }}>{s.scheduled ? (s.dueDays ? `${s.dueDays} gün gecikmiş` : 'Bugün') : `${s.days} gün`}</span>
            </div>
            <p style={{ fontSize: 11.5, color: T.textSoft, margin: '4px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lead.result}{canSeePhone ? ` · ${lead.phone}` : ''}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

const REMINDER_RULE_LABELS = {
  [WAITING_APPOINTMENT_RESULT]: { title: 'Randevu Alınamadı', color: '#D99A22' },
  'Randevuya gelmedi': { title: 'Randevuya Gelmedi', color: '#E24B4A' },
  'Cevap yazıldı, müşteriden dönüş gelmedi': { title: 'Cevap Yazıldı, Dönüş Gelmedi', color: '#9CA3AF' },
  'Satın almadı': { title: 'Satın Almadı', color: '#EF9F27' },
  'Randevu aldı': { title: 'Randevu Aldı (hatırlatma)', color: '#1D9E75' },
}
const REMINDER_RULE_ORDER = [WAITING_APPOINTMENT_RESULT, 'Randevuya gelmedi', 'Cevap yazıldı, müşteriden dönüş gelmedi', 'Satın almadı', 'Randevu aldı']

function OpportunitiesTab({ leads, leadNotes = [], noteCountMap, rules, ruleMap, canEditRules, isSuperAdmin, filterBranch, activeBranches, branchName, onSaveRule, canSeePhone, canSeeRevenue, onOpenLead, users, currentUser, canEditAny, canEditLead, followUpEvents, onSaveFollowUp, followUpError }) {
  const [ruleBranchId, setRuleBranchId] = useState(
    isSuperAdmin ? (filterBranch !== 'all' ? filterBranch : (activeBranches[0]?.id || '')) : null
  )
  const [editValues, setEditValues] = useState({})
  const [savingKey, setSavingKey] = useState(null)
  const targetBranchId = isSuperAdmin ? ruleBranchId : (leads[0]?.branch_id || null)
  const branchRules = rules.filter(r => r.branch_id === targetBranchId)

  function fieldKey(ruleId, field) { return `${ruleId}__${field}` }
  function getValue(rule, field) {
    const k = fieldKey(rule.id, field)
    return editValues[k] !== undefined ? editValues[k] : rule[field]
  }
  function setValue(rule, field, value) {
    setEditValues(prev => ({ ...prev, [fieldKey(rule.id, field)]: value }))
  }
  async function saveRule(rule) {
    setSavingKey(rule.id)
    await onSaveRule({
      id: rule.id,
      day_1: Number(getValue(rule, 'day_1')) || 1,
      day_2: Number(getValue(rule, 'day_2')) || 1,
      day_3: Number(getValue(rule, 'day_3')) || 1,
      cold_after: Number(getValue(rule, 'cold_after')) || 1,
    })
    setSavingKey(null)
  }

  return (
    <div>
      <FollowUpCenter key={isSuperAdmin ? filterBranch : currentUser.branch_id} leads={leads} leadNotes={leadNotes} users={users} currentUser={currentUser}
        canEditAny={canEditAny} canSeePhone={canSeePhone} canSeeRevenue={canSeeRevenue} branchName={branchName} showBranch={isSuperAdmin && filterBranch === 'all'}
        scopeBranchIds={isSuperAdmin && filterBranch === 'all' ? activeBranches.map(branch => branch.id) : [isSuperAdmin ? filterBranch : currentUser.branch_id].filter(Boolean)}
        getLegacyReminder={lead => legacyStaleness(lead, noteCountMap[lead.id] || 0, ruleMap[`${lead.branch_id}__${lead.result}`] || null)}
        buildWhatsappUrl={buildWhatsappUrl} onOpenLead={onOpenLead} canEditLead={canEditLead}
        onSave={onSaveFollowUp} events={followUpEvents} loadError={followUpError} />

      {/* HATIRLATMA KURALLARI */}
      <div style={{ background: '#fff', border: `1px solid ${T.border}`, borderRadius: 14, padding: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <p style={{ fontWeight: 700, fontSize: 15, margin: 0 }}>⚙️ Hatırlatma Kuralları</p>
          {isSuperAdmin && (
            <select value={ruleBranchId || ''} onChange={e => setRuleBranchId(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: 8, border: `1px solid ${T.border}`, fontSize: 13 }}>
              {activeBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
        </div>

        {!canEditRules && <p style={{ fontSize: 12.5, color: T.textSoft, marginBottom: 10 }}>Bu kuralları sadece şube yöneticisi değiştirebilir.</p>}

        {REMINDER_RULE_ORDER.map(resultKey => {
          const rule = branchRules.find(r => r.result === resultKey)
          if (!rule) return null
          const meta = REMINDER_RULE_LABELS[resultKey]
          return (
            <div key={rule.id} style={{ padding: '12px 0', borderTop: `1px solid ${T.border}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: meta.color }} />
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{meta.title}</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {['day_1', 'day_2', 'day_3', 'cold_after'].map((field, i) => (
                  <div key={field} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <label style={{ fontSize: 10.5, color: T.textSoft }}>
                      {i < 3 ? `${i + 1}. temas (gün)` : 'Soğuma (gün)'}
                    </label>
                    <input type="number" min={1} disabled={!canEditRules}
                      value={getValue(rule, field)}
                      onChange={e => setValue(rule, field, e.target.value)}
                      style={{ width: 70, padding: '6px 8px', borderRadius: 8, border: `1px solid ${T.border}`, fontSize: 13 }} />
                  </div>
                ))}
                {canEditRules && (
                  <button onClick={() => saveRule(rule)} disabled={savingKey === rule.id} style={{
                    alignSelf: 'flex-end', padding: '7px 14px', borderRadius: 8, border: 'none',
                    background: '#7C5CFC', color: '#fff', fontWeight: 600, fontSize: 12.5,
                    cursor: 'pointer', marginBottom: 1,
                  }}>
                    {savingKey === rule.id ? 'Kaydediliyor...' : 'Kaydet'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}


// "Müşteri oldu" durumu kasıtlı olarak yok - zaten takip gerektirmeyen, sonuçlanmış bir durum.
const WHATSAPP_TEMPLATES = {
  [WAITING_APPOINTMENT_RESULT]: (name, service) =>
    `Merhaba ${name}, ${service ? `${service} hakkında ` : ''}görüşmüştük. Size uygun randevuyu birlikte netleştirebiliriz; hangi gün ve saat sizin için daha uygun?`,
  'Randevu aldı': (name, service) =>
    `Merhaba ${name}! 🌟 ${service ? `${service} için ` : ''}randevunuza çok az kaldı, sizi ağırlamak için sabırsızlanıyoruz. Yol tarifine ihtiyacınız var mı?`,
  'Randevuya gelmedi': (name) =>
    `Merhaba ${name}, sizi randevuda göremedik, umarım her şey yolundadır 🙏 Hemen size en uygun yeni bir gün ayarlayalım, hangi gün size iyi gelir?`,
  'Satın almadı': (name, service) =>
    `Merhaba ${name}! ${service ? `${service} ` : ''}konusunda hâlâ kararsızsanız, size özel bir seçenek sunabiliriz. 2 dakikalık bir görüşmeyle netleştirelim mi?`,
  'Cevap yazıldı, müşteriden dönüş gelmedi': (name) =>
    `Merhaba ${name}, sizi bekliyoruz! ✨ Aklınıza gelen soruları şimdi sorabilirsiniz, hemen yanıtlayalım. Şimdi uygun musunuz?`,
}

function normalizeWhatsappPhone(phone) {
  // Eski kayıtlar +90, 90, 0 ile başlayan ya da boşluklu yazılmış olabilir.
  // WhatsApp'a her zaman Türkiye ülke kodu dahil, tek ve temiz numarayı gönderiyoruz.
  let digits = String(phone || '').replace(/[^\d]/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (/^5\d{9}$/.test(digits)) digits = `90${digits}`
  return /^905\d{9}$/.test(digits) ? digits : null
}

function buildWhatsappUrl(lead) {
  const template = WHATSAPP_TEMPLATES[lead.result] || (isWaitingAppointmentResult(lead.result) ? WHATSAPP_TEMPLATES[WAITING_APPOINTMENT_RESULT] : null)
  const phone = normalizeWhatsappPhone(lead.phone)
  if (!template || !phone) return null
  const message = template(lead.name, lead.service)
  // api.whatsapp.com, iPhone'da wa.me yönlendirmesini atlayıp sohbeti doğrudan açar.
  return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}`
}

function clientListData(leads, { search = '', statusFilter = 'all', sort = 'priority' } = {}) {
  const normalizedSearch = search.trim().toLocaleLowerCase('tr')
  const counts = leads.reduce((result, lead) => {
    const status = getAppointmentStatus(lead)
    result[status] = (result[status] || 0) + 1
    if (hasMissingSaleAmount(lead)) result.missing_amount = (result.missing_amount || 0) + 1
    return result
  }, {})
  const rows = leads.filter(lead => {
    if (statusFilter === 'missing_amount') {
      if (!hasMissingSaleAmount(lead)) return false
    } else if (statusFilter !== 'all' && getAppointmentStatus(lead) !== statusFilter) return false
    return !normalizedSearch || [lead.name, lead.phone, lead.service, lead.channel, lead.note]
      .some(value => String(value || '').toLocaleLowerCase('tr').includes(normalizedSearch))
  }).sort((a, b) => {
    if (sort === 'newest') return new Date(b.date) - new Date(a.date)
    const priority = { waiting_appointment: 0, needs_result: 1, upcoming: 2, no_show: 3, not_bought: 4, awaiting_reply: 5, customer: 6 }
    const rank = priority[getAppointmentStatus(a)] - priority[getAppointmentStatus(b)]
    if (rank !== 0) return rank
    return new Date(b.appointment_at || b.date) - new Date(a.appointment_at || a.date)
  })
  return { counts, rows }
}

function ClientStatusFilters({ counts, total, selected, onSelect }) {
  const filters = [
    ['all', 'Tümü'], ['waiting_appointment', 'Randevu alınamadı'], ['needs_result', 'Sonuç bekliyor'], ['upcoming', 'Yaklaşan'],
    ['customer', 'Müşteri oldu'], ['missing_amount', 'Tutar girilmemiş'], ['no_show', 'Gelmedi'], ['not_bought', 'Satın almadı'],
  ].filter(([value]) => value !== 'missing_amount' || (counts.missing_amount || 0) > 0 || selected === 'missing_amount')

  return <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 14 }}>
    {filters.map(([value, label]) => {
      const active = selected === value
      const config = value === 'missing_amount' ? { color: '#854F0B', bg: '#FCF3DE' } : APPOINTMENT_STATUS[value]
      const count = value === 'all' ? total : (counts[value] || 0)
      return <button key={value} type="button" onClick={() => onSelect(value)} aria-pressed={active} style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 99, padding: '6px 10px',
        border: active ? `1px solid ${config?.color || T.primary}` : `1px solid ${T.border}`,
        background: active ? (config?.bg || T.primaryLight) : '#fff', color: active ? (config?.color || T.primary) : T.textSoft,
        fontSize: 11.5, fontWeight: 700, cursor: 'pointer',
      }}>
        {config && <span style={{ width: 6, height: 6, borderRadius: '50%', background: config.color }} />}
        {label} <span style={{ opacity: .72 }}>{count}</span>
      </button>
    })}
  </div>
}

function MissingSaleAmountNotice({ count, filtered, onFilter }) {
  if (!count) return null
  return <div role="status" style={{ background: '#FCF3DE', border: '1px solid #EED5A6', borderRadius: 9, padding: '11px 13px', marginBottom: 14, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
    <div style={{ flex: '1 1 230px', minWidth: 0, color: '#854F0B', fontSize: 12, lineHeight: 1.5 }}>
      <strong>{count} satış kaydında geçerli tutar yok.</strong><br />
      {filtered ? 'Bu listede tutarı boş, sıfır veya geçersiz satışlar var. Yetkiniz varsa “Tutar gir” ile gerçek tutarı tamamlayın.' : 'Eski satışların tutarını tamamlayın. Yeni ve düzenlenen satışlar geçerli tutar olmadan kaydedilemez.'}
      {' '}Gerçek tutar bilinmiyorsa 1 TL gibi geçici bir değer yazmayın.
    </div>
    {!filtered && <button type="button" onClick={onFilter} style={{ border: '1px solid #D4AE67', borderRadius: 8, padding: '7px 10px', color: '#854F0B', background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>Eksik tutarları aç</button>}
  </div>
}

function LeadRow({ lead, canSeePhone, canEdit, onEdit, showBranch, branchName, isMobile, noteCount = 0, rule = null }) {
  const followUp = staleness(lead, noteCount, rule)
  const status = getAppointmentStatus(lead)
  const appointment = lead.appointment_at ? new Date(lead.appointment_at) : null
  const hasAppointment = appointment && !Number.isNaN(appointment.getTime())
  const whatsappUrl = canSeePhone ? buildWhatsappUrl(lead) : null
  const missingAmount = hasMissingSaleAmount(lead)

  let nextStep = 'Kayıt bekliyor'
  let nextStepColor = T.textSoft
  if (missingAmount) {
    nextStep = 'Satış tutarını tamamla'
    nextStepColor = T.orange
  } else if (lead.followup?.closed_at) {
    nextStep = `Takip kapalı · ${lead.followup.close_reason}`
  } else if (lead.followup?.next_followup_at) {
    nextStep = `Takip · ${new Date(lead.followup.next_followup_at).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`
    nextStepColor = followUp?.level === 'critical' ? T.red : T.primary
  } else if (status === 'waiting_appointment') {
    nextStep = 'Randevu için takip et'
    nextStepColor = T.orange
  } else if (status === 'needs_result') {
    nextStep = hasAppointment ? `Sonucu güncelle · ${appointment.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' })}` : 'Sonucu güncelle'
    nextStepColor = T.orange
  } else if (status === 'upcoming') {
    nextStep = `Randevu · ${appointment.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' })} ${appointment.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`
    nextStepColor = T.primary
  } else if (followUp?.level === 'cold') {
    nextStep = 'Takip soğuk'
  } else if (followUp) {
    nextStep = `${followUp.days} gün önce takip zamanı geldi`
    nextStepColor = followUp.level === 'critical' ? T.red : T.orange
  } else if (hasAppointment) {
    nextStep = appointment.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  const detailButton = canEdit ? (
    <button onClick={() => onEdit(lead)} style={{
      border: `1px solid ${T.border}`, background: '#fff', color: T.text, borderRadius: 8,
      padding: isMobile ? '6px 9px' : '7px 10px', cursor: 'pointer', fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap',
    }}>{missingAmount ? 'Tutar gir' : 'Detay'}</button>
  ) : null

  if (isMobile) {
    return (
      <div style={{ padding: '13px 0', borderBottom: `1px solid ${T.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ fontWeight: 700, fontSize: 14.5, margin: 0, color: T.text }}>{lead.name}</p>
            <p style={{ fontSize: 12, color: T.textSoft, margin: '3px 0 0' }}>{lead.service || 'Hizmet belirtilmedi'} · {lead.channel}{showBranch && ` · ${branchName}`}</p>
          </div>
          {detailButton}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 9 }}>
          <AppointmentStatusBadge status={status} compact />
          {missingAmount ? <span style={{ fontSize: 11, fontWeight: 700, color: '#854F0B', background: '#FCF3DE', padding: '3px 8px', borderRadius: 99 }}>Tutar girilmemiş</span> : lead.sale_amount != null && <span style={{ fontSize: 11, fontWeight: 700, color: T.green, background: T.greenBg, padding: '3px 8px', borderRadius: 99 }}>{fmtTL(lead.sale_amount)}</span>}
          {whatsappUrl && <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ color: T.green, fontSize: 12, textDecoration: 'none', fontWeight: 700 }}>WhatsApp</a>}
        </div>
        <p style={{ margin: '8px 0 0', color: nextStepColor, fontSize: 12.5, fontWeight: 600 }}>{nextStep}</p>
      </div>
    )
  }

  const columns = showBranch ? '0.82fr 1.35fr 1.05fr 1.05fr 1.15fr .7fr .46fr' : '1.4fr 1.1fr 1.1fr 1.15fr .72fr .48fr'
  return (
    <div style={{
      display: 'grid', gridTemplateColumns: columns, gap: 12, padding: '13px 0', borderBottom: `1px solid ${T.border}`,
      fontSize: 13, alignItems: 'center', minWidth: 790,
    }}>
      {showBranch && <span style={{ fontSize: 12, color: T.textSoft }}>{branchName}</span>}
      <div style={{ minWidth: 0 }}>
        <p style={{ fontWeight: 700, margin: 0, color: T.text, fontSize: 13.5 }}>{lead.name}</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, minWidth: 0 }}>
          <span style={{ color: T.textSoft, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{canSeePhone ? (lead.phone || 'Telefon yok') : '••• gizli'}</span>
          {whatsappUrl && <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" title="WhatsApp'tan yaz" style={{ color: T.green, textDecoration: 'none', fontSize: 12 }}>◉</a>}
        </div>
      </div>
      <div style={{ minWidth: 0 }}>
        <p style={{ color: T.text, margin: 0, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{lead.service || 'Hizmet belirtilmedi'}</p>
        <p style={{ color: T.textSoft, margin: '3px 0 0', fontSize: 11.5 }}>{lead.channel}</p>
      </div>
      <span><AppointmentStatusBadge status={status} compact />{missingAmount && <span style={{ display: 'block', color: '#854F0B', fontSize: 11, fontWeight: 700, marginTop: 5 }}>Tutar girilmemiş</span>}</span>
      <span style={{ color: nextStepColor, fontSize: 12, fontWeight: 600, lineHeight: 1.35 }}>{nextStep}</span>
      <span style={{ color: missingAmount ? '#854F0B' : lead.sale_amount != null ? T.green : T.textFaint, fontSize: 12.5, fontWeight: missingAmount || lead.sale_amount != null ? 700 : 500 }}>{missingAmount ? 'Eksik' : lead.sale_amount != null ? fmtTL(lead.sale_amount) : '—'}</span>
      <span>{detailButton}</span>
    </div>
  )
}

const META_APP_ID_PUBLIC = '2419489471794373' // Public App ID, gizli değil - OAuth URL'inde kullanılır
const META_REDIRECT_URI = 'https://musteritakip.net/.netlify/functions/meta-oauth-callback'

function MetaConnectionPanel({ branchId, branchName, healthReport, onSynced }) {
  const [connection, setConnection] = useState(null) // null: yükleniyor, false: bağlı değil, obje: bağlı
  const [connectionError, setConnectionError] = useState('')
  const [accounts, setAccounts] = useState(null)
  const [selecting, setSelecting] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [msg, setMsg] = useState('')
  const [rangeStart, setRangeStart] = useState(() => {
    return `${turkeyDateString().slice(0, 7)}-01`
  })
  const [rangeEnd, setRangeEnd] = useState(() => turkeyDateString())

  useEffect(() => {
    if (!branchId) return
    loadConnection()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  async function loadConnection() {
    setConnection(null)
    setConnectionError('')
    try {
      const { data, error } = await supabase.rpc('get_meta_connection_health')
      if (error || !Array.isArray(data)) throw new Error('Bağlantı bilgisi okunamadı. Güncelleme 6 SQL kurulumunu kontrol edip paneli yenileyin.')
      setConnection(data.find(c => c.branch_id === branchId) || false)
    } catch (error) {
      setConnectionError(error.message)
      setConnection(false)
    }
  }

  function connectMeta() {
    const authUrl = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${META_APP_ID_PUBLIC}&redirect_uri=${encodeURIComponent(META_REDIRECT_URI)}&scope=ads_read&state=${branchId}`
    window.location.href = authUrl
  }

  async function loadAccounts() {
    setSelecting(true)
    setMsg('')
    try {
      const res = await fetch(`/.netlify/functions/meta-list-accounts?branch_id=${branchId}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setAccounts(data.accounts || [])
    } catch (err) {
      setMsg('Hesaplar alınamadı: ' + err.message)
    }
  }

  async function selectAccount(acc) {
    setMsg('')
    try {
      const res = await fetch('/.netlify/functions/meta-select-account', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch_id: branchId, ad_account_id: acc.id, ad_account_name: acc.name }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setSelecting(false)
      setAccounts(null)
      await loadConnection()
      await onSynced?.()
    } catch (err) {
      setMsg('Hesap kaydedilemedi: ' + err.message)
    }
  }

  async function fetchInsights() {
    if (!rangeStart || !rangeEnd) {
      setMsg('Başlangıç ve bitiş tarihini seçin.')
      return
    }
    if (rangeStart > rangeEnd) {
      setMsg('Başlangıç tarihi bitiş tarihinden sonra olamaz.')
      return
    }
    setFetching(true)
    setMsg('')
    try {
      const res = await authenticatedNetlifyFetch('/.netlify/functions/fetch-meta-insights', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch_id: branchId, since: rangeStart, until: rangeEnd }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setMsg(`✅ ${data.since}–${data.until} aralığında ${data.inserted} gün doğrulandı; sıfır sonuçlu günler dahil. Bugünkü sonuçlar geçicidir.`)
    } catch (err) {
      setMsg('Veri çekilemedi: ' + err.message)
    }
    await onSynced?.()
    setFetching(false)
  }

  async function disconnectMeta() {
    if (!window.confirm('Meta bağlantısını kesmek istediğinize emin misiniz? Yeniden bağlanmanız gerekecek.')) return
    setMsg('')
    try {
      const { error } = await supabase.from('meta_connections').delete().eq('branch_id', branchId)
      if (error) throw error
      await loadConnection()
      await onSynced?.()
    } catch (err) {
      setMsg('Bağlantı kesilemedi: ' + err.message)
    }
  }

  if (connection === null) {
    return <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: '1rem', marginBottom: 16 }}>
      <p style={{ fontSize: 13, color: T.textSoft }}>Meta bağlantı durumu kontrol ediliyor...</p>
    </div>
  }
  if (connectionError) return <div role="alert" style={{ padding: 16, marginBottom: 16, background: '#FFF8EA', borderRadius: 12 }}>{connectionError}</div>

  const expiresAt = connection && connection.token_expires_at ? new Date(connection.token_expires_at) : null
  const validExpiry = expiresAt && !Number.isNaN(expiresAt.getTime())
  const daysUntilExpiry = validExpiry ? Math.ceil((expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)) : null
  const tokenExpired = daysUntilExpiry != null && daysUntilExpiry <= 0
  const tokenExpiringSoon = daysUntilExpiry != null && daysUntilExpiry > 0 && daysUntilExpiry <= 7

  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: '1.1rem', marginBottom: 16 }}>
      <p style={{ fontWeight: 600, fontSize: 15, margin: '0 0 4px' }}>📊 Meta Reklam Hesabı — {branchName}</p>
      {healthReport && <MetaDataHealth report={healthReport} expanded />}

      {!connection && (
        <>
          <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 12px' }}>Meta (Facebook/Instagram) reklam hesabınızı bağlayın, harcama ve mesaj verileri otomatik çekilsin.</p>
          <button onClick={connectMeta} style={{ padding: '9px 16px', borderRadius: 8, background: '#1877F2', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>
            Meta ile Bağlan
          </button>
        </>
      )}

      {connection && !connection.ad_account_id && !selecting && (
        <>
          <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 12px' }}>Bağlantı kuruldu, şimdi hangi reklam hesabını kullanacağınızı seçin.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={loadAccounts} style={{ padding: '9px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>
              Reklam Hesabı Seç
            </button>
            <button onClick={disconnectMeta} style={{ padding: '9px 16px', borderRadius: 8, background: 'transparent', color: '#c0392b', border: '1px solid #c0392b', cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>
              Bağlantıyı Kes
            </button>
          </div>
        </>
      )}

      {selecting && accounts && (
        <div>
          <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 10px' }}>Bir reklam hesabı seçin:</p>
          {accounts.length === 0 && <p style={{ fontSize: 13, color: '#c0392b' }}>Erişilebilir reklam hesabı bulunamadı.</p>}
          {accounts.map(acc => (
            <button key={acc.id} onClick={() => selectAccount(acc)} style={{
              display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 8,
              border: `1px solid ${T.border}`, background: 'transparent', color: T.text, cursor: 'pointer', marginBottom: 6, fontSize: 13.5,
            }}>
              {acc.name} <span style={{ color: T.textSoft, fontSize: 12 }}>({acc.id})</span>
            </button>
          ))}
        </div>
      )}

      {connection && connection.ad_account_id && (
        <>
          <p style={{ fontSize: 13, color: '#2e7d32', margin: '0 0 4px' }}>✅ Bağlı: {connection.ad_account_name}</p>
          {(tokenExpired || tokenExpiringSoon) && (
            <div style={{
              marginTop: 10, padding: '10px 12px', borderRadius: 9,
              border: `1px solid ${tokenExpired ? '#f2b8b5' : '#f0d28a'}`,
              background: tokenExpired ? '#fff1f0' : '#fff8e6',
              color: tokenExpired ? '#b42318' : '#8a5a00', fontSize: 12.5, lineHeight: 1.5,
            }}>
              <strong>{tokenExpired ? 'Meta bağlantısının süresi doldu.' : `Meta bağlantısı ${daysUntilExpiry} gün içinde sona erecek.`}</strong>{' '}
              Verilerin kesilmemesi için bağlantıyı yenileyin.
              <button type="button" onClick={connectMeta} style={{
                display: 'block', marginTop: 8, padding: '7px 11px', borderRadius: 7,
                border: 'none', background: '#1877F2', color: '#fff', cursor: 'pointer', fontWeight: 700, fontSize: 12,
              }}>
                Meta bağlantısını yenile
              </button>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 11.5, color: T.textSoft }}>
              Başlangıç
              <input type="date" value={rangeStart} max={rangeEnd} onChange={e => setRangeStart(e.target.value)} style={{ padding: '8px 10px', fontSize: 12.5, minWidth: 145 }} />
            </label>
            <label style={{ display: 'grid', gap: 4, fontSize: 11.5, color: T.textSoft }}>
              Bitiş
              <input type="date" value={rangeEnd} min={rangeStart} max={turkeyDateString()} onChange={e => setRangeEnd(e.target.value)} style={{ padding: '8px 10px', fontSize: 12.5, minWidth: 145 }} />
            </label>
            <button onClick={fetchInsights} disabled={fetching || tokenExpired} style={{
              padding: '9px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none',
              cursor: fetching || tokenExpired ? 'not-allowed' : 'pointer', opacity: fetching || tokenExpired ? 0.6 : 1,
              fontWeight: 600, fontSize: 13.5,
            }}>
              {fetching ? 'Veriler çekiliyor...' : 'Seçili Tarih Aralığını Çek'}
            </button>
            {!tokenExpired && !tokenExpiringSoon && <button type="button" onClick={connectMeta} style={{ padding: '9px 12px', borderRadius: 8, background: '#fff', color: '#1877F2', border: '1px solid #1877F2', cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>Meta bağlantısını yenile</button>}
            <button onClick={disconnectMeta} style={{ padding: '9px 16px', borderRadius: 8, background: 'transparent', color: '#c0392b', border: '1px solid #c0392b', cursor: 'pointer', fontWeight: 600, fontSize: 13.5 }}>
              Bağlantıyı Kes
            </button>
          </div>
        </>
      )}

      {msg && <p style={{ fontSize: 12.5, color: msg.startsWith('✅') ? '#2e7d32' : '#c0392b', marginTop: 10 }}>{msg}</p>}
    </div>
  )
}

function AdsBranchSelector({ branches, selectedBranch, onSelectBranch, isMobile }) {
  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: isMobile ? '1rem' : '1.25rem', marginBottom: 16 }}>
      <p style={{ fontWeight: 600, fontSize: 15, margin: '0 0 10px' }}>Şube seçin</p>
      <select value={selectedBranch} onChange={e => onSelectBranch(e.target.value)} style={{ ...inputStyle, width: '100%' }}>
        {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </div>
  )
}

const WEEKDAYS = [
  { key: 'mon', label: 'Pazartesi' },
  { key: 'tue', label: 'Salı' },
  { key: 'wed', label: 'Çarşamba' },
  { key: 'thu', label: 'Perşembe' },
  { key: 'fri', label: 'Cuma' },
  { key: 'sat', label: 'Cumartesi' },
  { key: 'sun', label: 'Pazar' },
]

function WorkingHoursEditor({ branch, onSave }) {
  const initial = branch.working_hours || {}
  const [hours, setHours] = useState(() => {
    const h = {}
    WEEKDAYS.forEach(d => { h[d.key] = initial[d.key] || null })
    return h
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  function toggleDay(key) {
    setHours(h => ({ ...h, [key]: h[key] ? null : { open: '09:30', close: '19:30' } }))
    setSaved(false)
  }
  function setTime(key, field, value) {
    setHours(h => ({ ...h, [key]: { ...h[key], [field]: value } }))
    setSaved(false)
  }

  async function save() {
    setSaving(true)
    await onSave(branch.id, hours)
    setSaving(false)
    setSaved(true)
  }

  return (
    <div style={{ background: T.cardSoft, border: `1px solid ${T.border}`, borderRadius: 10, padding: '14px 16px', marginTop: 8 }}>
      <p style={{ fontSize: 13, fontWeight: 600, margin: '0 0 10px' }}>Çalışma saatleri — {branch.name}</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {WEEKDAYS.map(d => (
          <div key={d.key} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, width: 100, flexShrink: 0, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!hours[d.key]} onChange={() => toggleDay(d.key)} />
              {d.label}
            </label>
            {hours[d.key] ? (
              <>
                <input type="time" value={hours[d.key].open} onChange={e => setTime(d.key, 'open', e.target.value)}
                  style={{ ...inputStyle, width: 110, padding: 6, fontSize: 13 }} />
                <span style={{ fontSize: 12, color: T.textFaint }}>—</span>
                <input type="time" value={hours[d.key].close} onChange={e => setTime(d.key, 'close', e.target.value)}
                  style={{ ...inputStyle, width: 110, padding: 6, fontSize: 13 }} />
              </>
            ) : (
              <span style={{ fontSize: 12, color: T.textFaint }}>Kapalı</span>
            )}
          </div>
        ))}
      </div>
      <button onClick={save} disabled={saving} style={{
        marginTop: 14, padding: '7px 16px', borderRadius: 8, background: T.primary, color: '#fff',
        border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 500
      }}>
        {saving ? 'Kaydediliyor...' : saved ? 'Kaydedildi ✓' : 'Saatleri Kaydet'}
      </button>
    </div>
  )
}

function BookingLinkActions({ link, branchName }) {
  const [copied, setCopied] = useState(false)
  const waShareUrl = `https://wa.me/?text=${encodeURIComponent(`${branchName} için online randevu sayfamız: ${link}`)}`

  function copyLink() {
    navigator.clipboard?.writeText(link)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <button onClick={copyLink} style={{
        padding: '9px 14px', borderRadius: 9, border: 'none', background: T.primary, color: '#fff',
        fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap',
      }}>{copied ? 'Kopyalandı ✓' : 'Linki kopyala'}</button>
      <a href={waShareUrl} target="_blank" rel="noreferrer" style={{
        padding: '9px 14px', borderRadius: 9, border: '1px solid #1FAA6D', color: '#147561', background: '#F4FBF7',
        fontWeight: 700, fontSize: 12.5, textDecoration: 'none', whiteSpace: 'nowrap',
      }}>WhatsApp'ta paylaş</a>
      <a href={link} target="_blank" rel="noreferrer" style={{
        padding: '9px 14px', borderRadius: 9, border: `1px solid ${T.border}`, color: T.textSoft, background: '#fff',
        fontWeight: 700, fontSize: 12.5, textDecoration: 'none', whiteSpace: 'nowrap',
      }}>Sayfayı gör</a>
    </div>
  )
}

// Her kullanıcı yalnızca kendi şubesinin, Süper Admin ise tüm aktif şubelerin
// herkese açık randevu sayfasına hızlıca erişebilir.
function OnlineBookingLinkCard({ branchId, branchName }) {
  const link = `https://musteritakip.net/randevu/${branchId}`

  return (
    <div style={{ ...cardStyle, padding: '1.25rem', marginBottom: 16, background: 'linear-gradient(135deg, #FFFFFF 0%, #F7F5FF 100%)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 16 }}>
        <span style={{ width: 40, height: 40, borderRadius: 12, background: T.primary, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 19, flexShrink: 0 }}>↗</span>
        <div>
          <p style={{ fontWeight: 800, fontSize: 15, margin: '0 0 4px', color: T.text }}>Online randevu linkiniz</p>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: 0 }}>Bu linki müşterilerinizle paylaşarak 7/24 randevu alabilirsiniz.</p>
        </div>
      </div>
      <div style={{ padding: '10px 12px', borderRadius: 10, border: `1px solid ${T.border}`, background: '#fff', fontSize: 12.5, fontFamily: 'monospace', color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 10 }}>{link}</div>
      <BookingLinkActions link={link} branchName={branchName} />
    </div>
  )
}

function BranchBookingLinksPanel({ branches, isMobile }) {
  if (branches.length === 0) return null

  return (
    <div style={{ ...cardStyle, padding: isMobile ? 14 : 18, marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div>
          <p style={{ fontWeight: 800, fontSize: 16, margin: '0 0 4px', color: T.text }}>Şube randevu linkleri</p>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: 0 }}>Her şubenin müşterilerle paylaşacağı herkese açık randevu sayfası.</p>
        </div>
        <span style={{ padding: '5px 9px', borderRadius: 999, background: T.primaryLight, color: T.primary, fontSize: 11.5, fontWeight: 800 }}>{branches.length} aktif şube</span>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        {branches.map(branch => {
          const link = `https://musteritakip.net/randevu/${branch.id}`
          return (
            <div key={branch.id} style={{ border: `1px solid ${T.border}`, borderRadius: 12, padding: isMobile ? 12 : 14, background: '#FCFCFD' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                  <p style={{ fontWeight: 800, fontSize: 14, color: T.text, margin: '0 0 7px' }}>🏪 {branch.name}</p>
                  <p title={link} style={{ fontFamily: 'monospace', color: T.textSoft, background: '#fff', border: `1px solid ${T.border}`, padding: '8px 10px', borderRadius: 8, margin: 0, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{link}</p>
                </div>
                <BookingLinkActions link={link} branchName={branch.name} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BranchManagement({ branches, onAdd, onToggleActive, onDelete, onSaveWorkingHours }) {
  const [name, setName] = useState('')
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null)
  const [editingHoursFor, setEditingHoursFor] = useState(null)

  async function submit(e) {
    e.preventDefault()
    if (!name.trim()) return
    await onAdd({ id: uid(), name: name.trim() })
    setName('')
  }

  async function handleDelete(id) {
    if (confirmingDeleteId !== id) { setConfirmingDeleteId(id); return }
    await onDelete(id)
    setConfirmingDeleteId(null)
  }

  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: '1.25rem', marginTop: '1.5rem' }}>
      <p style={{ fontWeight: 600, fontSize: 16, margin: '0 0 4px' }}>Şube ekle</p>
      <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 12px' }}>Bir şubeyi pasif yaparsan panelde görünmez ama tüm verisi (kayıtlar, kullanıcılar) korunur, istediğin zaman tekrar aktif edebilirsin. Silersen veri arşive taşınır ve şube panelden tamamen kalkar.</p>
      <form onSubmit={submit} style={{ display: 'flex', gap: 10 }}>
        <input placeholder="Şube adı (örn. Aris Kadıköy)" value={name} onChange={e => setName(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
        <button type="submit" style={{ padding: '8px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer' }}>Ekle</button>
      </form>
      <div style={{ marginTop: 12 }}>
        {branches.map(b => (
          <div key={b.id} style={{ padding: '4px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <p style={{ fontSize: 13, margin: 0, color: b.active === false ? '#bbb' : '#666' }}>🏪 {b.name}{b.active === false ? ' (pasif)' : ''}</p>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                <button onClick={() => setEditingHoursFor(editingHoursFor === b.id ? null : b.id)} style={{
                  fontSize: 12, fontWeight: 500, padding: '5px 12px', borderRadius: 6, cursor: 'pointer',
                  border: `1px solid ${T.primary}`, background: 'transparent', color: T.primary
                }}>
                  🕐 Çalışma Saatleri
                </button>
                <button onClick={() => onToggleActive(b.id, b.active)} style={{
                  fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 6, cursor: 'pointer',
                  border: b.active === false ? '1px solid #2e7d32' : '1px solid #c0392b',
                  background: b.active === false ? '#2e7d32' : '#c0392b',
                  color: '#fff'
                }}>
                  {b.active === false ? 'Aktif et' : 'Pasif yap'}
                </button>
                <button onClick={() => handleDelete(b.id)} style={{
                  fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 6, cursor: 'pointer',
                  border: confirmingDeleteId === b.id ? '1px solid #c0392b' : '1px solid #ddd',
                  background: confirmingDeleteId === b.id ? '#c0392b' : 'transparent',
                  color: confirmingDeleteId === b.id ? '#fff' : '#999'
                }}>
                  {confirmingDeleteId === b.id ? 'Emin misin?' : 'Sil'}
                </button>
              </div>
            </div>
            {editingHoursFor === b.id && <WorkingHoursEditor branch={b} onSave={onSaveWorkingHours} />}
          </div>
        ))}
      </div>
    </div>
  )
}

function BranchServiceManager({ services, branchId, branchName, onAdd, onDelete }) {
  const [name, setName] = useState('')
  const [confirmingId, setConfirmingId] = useState(null)

  async function submit(e) {
    e.preventDefault()
    if (!name.trim()) return
    await onAdd({ id: uid(), branch_id: branchId, name: name.trim() })
    setName('')
  }

  async function handleDelete(svc) {
    if (confirmingId !== svc.id) { setConfirmingId(svc.id); return }
    await onDelete(svc.id)
    setConfirmingId(null)
  }

  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: '1.25rem', marginTop: '1.5rem' }}>
      <p style={{ fontWeight: 600, fontSize: 16, margin: '0 0 4px' }}>Hizmet listesi {branchName ? `· ${branchName}` : ''}</p>
      <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 12px' }}>Bu şubenin görüşme formunda görünecek hizmetleri buradan yönetebilirsin.</p>
      <form onSubmit={submit} style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
        <input placeholder="Hizmet adı (örn. Saç boyama)" value={name} onChange={e => setName(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
        <button type="submit" style={{ padding: '8px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer' }}>Ekle</button>
      </form>
      {services.length === 0 ? (
        <p style={{ fontSize: 13, color: '#888' }}>Henüz hizmet eklenmedi.</p>
      ) : services.map(s => (
        <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0' }}>
          <p style={{ fontSize: 13, margin: 0, color: '#444' }}>{s.name}</p>
          <button onClick={() => handleDelete(s)} style={{
            fontSize: 12, padding: '4px 10px', borderRadius: 6, cursor: 'pointer',
            border: confirmingId === s.id ? '1px solid #c0392b' : '1px solid #ddd',
            background: confirmingId === s.id ? '#c0392b' : '#fff',
            color: confirmingId === s.id ? '#fff' : '#999'
          }}>
            {confirmingId === s.id ? 'Emin misin?' : 'Sil'}
          </button>
        </div>
      ))}
    </div>
  )
}
// Süper admin için: hangi işletmenin denemesinin ne zaman dolacağını/dolduğunu gösterir,
// ödeme onaylandığında tek tıkla 7 veya 30 gün uzatma imkanı sunar.
function SubscriptionManager({ users, branches, onExtend, onGrantUnlimited }) {
  const [busyId, setBusyId] = useState(null)
  function branchNameFor(id) { return (branches.find(b => b.id === id) || {}).name || '—' }

  // Hesap oluşturulurken seçilen izin şablonuna göre rol "staff" da olabildiği için
  // burada rol filtresi kullanmıyoruz. Böylece deneme süresi biten hiçbir müşteri
  // abonelik ekranından kaybolmaz; sistem sahibinin hesabı ise listelenmez.
  const billable = users.filter(u => u.role !== 'super_admin')
    .sort((a, b) => {
      const aEnd = a.trial_ends_at ? new Date(a.trial_ends_at).getTime() : Infinity
      const bEnd = b.trial_ends_at ? new Date(b.trial_ends_at).getTime() : Infinity
      return aEnd - bEnd
    })

  return (
    <div style={{ background: '#fff', border: `1px solid ${T.border}`, borderRadius: 14, padding: '1.25rem', marginBottom: 20 }}>
      <p style={{ fontWeight: 700, fontSize: 15, margin: '0 0 4px' }}>💳 Abonelik Yönetimi</p>
      <p style={{ fontSize: 12.5, color: T.textSoft, margin: '0 0 14px' }}>Ödeme bildirimi geldiğinde ilgili işletmenin süresini uzat.</p>
      {billable.length === 0 && <p style={{ fontSize: 13, color: T.textSoft }}>Henüz faturalandırılan bir hesap yok.</p>}
      {billable.map(u => {
        const isExpired = u.is_trial && u.trial_ends_at && new Date(u.trial_ends_at) < new Date()
        const isUnlimited = !u.is_trial
        return (
          <div key={u.id} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10,
            padding: '11px 0', borderTop: `1px solid ${T.border}`,
          }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>{branchNameFor(u.branch_id)}</div>
              <div style={{ fontSize: 12, color: T.textSoft, marginTop: 2 }}>
                {u.full_name || u.email}
                {isUnlimited && <span style={{ marginLeft: 8, color: '#1FAA6D', fontWeight: 600 }}>· Sınırsız erişim</span>}
                {!isUnlimited && u.trial_ends_at && (
                  <span style={{ marginLeft: 8, color: isExpired ? '#E5615F' : T.textSoft, fontWeight: isExpired ? 700 : 400 }}>
                    · {isExpired ? 'Süresi doldu: ' : 'Bitiş: '}{new Date(u.trial_ends_at).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                  </span>
                )}
              </div>
            </div>
            {!isUnlimited && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={async () => { setBusyId(u.id); await onExtend(u.id, 7); setBusyId(null) }}
                  disabled={busyId === u.id} style={{
                    fontSize: 12.5, fontWeight: 700, color: '#7C5CFC', background: '#fff', border: `1px solid ${T.primary}`,
                    borderRadius: 8, padding: '7px 14px', cursor: 'pointer',
                  }}>
                  {busyId === u.id ? '...' : '+7 Gün Uzat'}
                </button>
                <button onClick={async () => { setBusyId(u.id); await onExtend(u.id, 30); setBusyId(null) }}
                  disabled={busyId === u.id} style={{
                    fontSize: 12.5, fontWeight: 700, color: '#fff', background: '#7C5CFC', border: 'none',
                    borderRadius: 8, padding: '7px 14px', cursor: 'pointer',
                  }}>
                  {busyId === u.id ? '...' : '+30 Gün Uzat'}
                </button>
                <button onClick={async () => { setBusyId(u.id); await onGrantUnlimited(u.id); setBusyId(null) }}
                  disabled={busyId === u.id} style={{
                    fontSize: 12.5, fontWeight: 600, color: T.textSoft, background: '#fff', border: `1px solid ${T.border}`,
                    borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
                  }}>Sınırsız Yap</button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}


function UserManagement({ users, onToggle, onAdd, onDelete, onChangePassword, onChangeName, onChangeEmail, branches, templates, isMobile, currentUserId, isSuperAdmin }) {
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newFullName, setNewFullName] = useState('')
  const [newBranchId, setNewBranchId] = useState(branches[0]?.id || '')
  const [newTemplateId, setNewTemplateId] = useState('')
  const [newTrialDays, setNewTrialDays] = useState(30)
  const [addErr, setAddErr] = useState('')
  const [editingPwFor, setEditingPwFor] = useState(null)
  const [editingNameFor, setEditingNameFor] = useState(null)
  const [nameValue, setNameValue] = useState('')
  const [editingEmailFor, setEditingEmailFor] = useState(null)
  const [emailValue, setEmailValue] = useState('')
  const [confirmingDeleteFor, setConfirmingDeleteFor] = useState(null)

  const nonSuperAdminTemplates = (templates || []).filter(t => t.id !== 'tpl_super_admin')

  async function submitAdd(e) {
    e.preventDefault()
    setAddErr('')
    if (!newEmail.trim() || !newPassword.trim() || !newBranchId || !newTemplateId) {
      setAddErr('Tüm alanları doldurun.')
      return
    }
    if (users.some(u => u.email?.toLowerCase() === newEmail.trim().toLowerCase())) {
      setAddErr('Bu e-posta zaten kullanılıyor.')
      return
    }
    try {
      await onAdd({ email: newEmail.trim(), password: newPassword.trim(), full_name: newFullName.trim() || null, branch_id: newBranchId, permission_template_id: newTemplateId, active: true, trial_days: newTrialDays })
      setNewEmail(''); setNewPassword(''); setNewFullName('')
    } catch (err) {
      setAddErr(err.message || 'Kullanıcı oluşturulamadı, lütfen tekrar deneyin.')
    }
  }

  async function submitPasswordChange(userId) {
    await onChangePassword(userId)
    setEditingPwFor(null)
  }

  async function submitNameChange(userId) {
    const trimmed = nameValue.trim()
    if (!trimmed) return
    await onChangeName(userId, trimmed)
    setEditingNameFor(null); setNameValue('')
  }

  async function submitEmailChange(userId) {
    const trimmed = emailValue.trim()
    await onChangeEmail(userId, trimmed)
    setEditingEmailFor(null); setEmailValue('')
  }

  async function handleDelete(userId) {
    if (confirmingDeleteFor !== userId) { setConfirmingDeleteFor(userId); return }
    await onDelete(userId)
    setConfirmingDeleteFor(null)
  }

  return (
    <div style={{ background: T.card, border: '1px solid #e2e2e2', borderRadius: 12, padding: isMobile ? '1rem' : '1.25rem', marginTop: isMobile ? '1rem' : '1.5rem' }}>
      <p style={{ fontWeight: 600, fontSize: 16, margin: '0 0 4px' }}>Erişim yönetimi</p>
      <p style={{ fontSize: 13, color: T.textSoft, margin: '0 0 12px' }}>Ödeme alınmazsa ilgili şubenin erişimini buradan askıya alabilirsin.</p>

      {users.map(u => {
        const branch = branches.find(b => b.id === u.branch_id)
        const tplName = (templates || []).find(t => t.id === u.permission_template_id)?.name || u.role
        const isSelf = u.id === currentUserId
        return (
          <div key={u.id} style={{ padding: '10px 0', borderBottom: '1px solid #eee' }}>
            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', gap: isMobile ? 8 : 0 }}>
              <div>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{u.full_name || u.email}{isSelf && <span style={{ color: T.primary, fontWeight: 500 }}> (sen)</span>}</p>
                <p style={{ margin: 0, fontSize: 12, color: T.textSoft }}>{tplName} · {branch ? branch.name : '—'}</p>
                <p style={{ margin: '2px 0 0', fontSize: 11.5, color: T.textFaint }}>{u.email}</p>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', width: isMobile ? '100%' : 'auto' }}>
                <button onClick={() => { setEditingPwFor(editingPwFor === u.id ? null : u.id); setEditingNameFor(null); setEditingEmailFor(null) }}
                  style={{ fontSize: 12, padding: '6px 10px', borderRadius: 8, border: `1px solid ${T.border}`, background: T.card, color: '#6C5CE7', cursor: 'pointer', fontWeight: 500 }}>
                  Şifre sıfırla
                </button>
                <button onClick={() => { setEditingNameFor(editingNameFor === u.id ? null : u.id); setNameValue(u.full_name || ''); setEditingPwFor(null); setEditingEmailFor(null) }}
                  style={{ fontSize: 12, padding: '6px 10px', borderRadius: 8, border: `1px solid ${T.border}`, background: T.card, color: '#6C5CE7', cursor: 'pointer', fontWeight: 500 }}>
                  Ad değiştir
                </button>
                <button onClick={() => { setEditingEmailFor(editingEmailFor === u.id ? null : u.id); setEmailValue(u.email || ''); setEditingPwFor(null); setEditingNameFor(null) }}
                  style={{ fontSize: 12, padding: '6px 10px', borderRadius: 8, border: `1px solid ${T.border}`, background: T.card, color: '#6C5CE7', cursor: 'pointer', fontWeight: 500 }}>
                  E-posta düzenle
                </button>
                {!isSelf && (
                  <>
                    <button onClick={() => onToggle(u.id, u.active)} style={{
                      fontSize: 13, fontWeight: 600, padding: '6px 14px', borderRadius: 8, cursor: 'pointer',
                      border: u.active === false ? '1px solid #2e7d32' : '1px solid #c0392b',
                      background: u.active === false ? '#2e7d32' : '#c0392b',
                      color: '#fff'
                    }}>
                      {u.active === false ? 'Erişimi aç' : 'Erişimi askıya al'}
                    </button>
                    <button onClick={() => handleDelete(u.id)} style={{
                      fontSize: 12, padding: '6px 10px', borderRadius: 8, cursor: 'pointer',
                      border: confirmingDeleteFor === u.id ? '1px solid #c0392b' : '1px solid #ddd',
                      background: confirmingDeleteFor === u.id ? '#c0392b' : '#fff',
                      color: confirmingDeleteFor === u.id ? '#fff' : '#999'
                    }}>
                      {confirmingDeleteFor === u.id ? 'Emin misin?' : 'Sil'}
                    </button>
                  </>
                )}
              </div>
            </div>
            {editingPwFor === u.id && (
              <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 8, background: T.cardSoft, fontSize: 13, color: T.textSoft }}>
                Kullanıcıya şifre sıfırlama e-postası gönderilsin mi?
                <button onClick={() => submitPasswordChange(u.id)} style={{ marginLeft: 10, padding: '5px 12px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontSize: 12 }}>Mail gönder</button>
              </div>
            )}
            {editingEmailFor === u.id && (
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input type="email" placeholder="ornek@mail.com" value={emailValue} onChange={e => setEmailValue(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
                <button onClick={() => submitEmailChange(u.id)} style={{ padding: '8px 14px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontSize: 13 }}>Kaydet</button>
              </div>
            )}
            {editingNameFor === u.id && (
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <input type="text" placeholder="Ad Soyad" value={nameValue} onChange={e => setNameValue(e.target.value)} style={{ ...inputStyle, flex: 1 }} />
                <button onClick={() => submitNameChange(u.id)} style={{ padding: '8px 14px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontSize: 13 }}>Kaydet</button>
              </div>
            )}
          </div>
        )
      })}

      {isSuperAdmin && (
      <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #eee' }}>
        <p style={{ fontWeight: 600, fontSize: 14, margin: '0 0 10px' }}>Yeni kullanıcı ekle</p>
        <form onSubmit={submitAdd}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <input type="email" placeholder="E-posta (zorunlu)" value={newEmail} onChange={e => setNewEmail(e.target.value)} style={inputStyle} />
            <input placeholder="Geçici şifre" value={newPassword} onChange={e => setNewPassword(e.target.value)} style={inputStyle} />
          </div>
          <input type="text" placeholder="Ad Soyad (isteğe bağlı)" value={newFullName} onChange={e => setNewFullName(e.target.value)} style={{ ...inputStyle, width: '100%', marginBottom: 10 }} />
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <select value={newBranchId} onChange={e => setNewBranchId(e.target.value)} style={inputStyle}>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <select value={newTemplateId} onChange={e => setNewTemplateId(e.target.value)} style={inputStyle}>
              <option value="">İzin şablonu seç...</option>
              {nonSuperAdminTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          {isSuperAdmin && (
            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12, color: T.textSoft, fontWeight: 600, display: 'block', marginBottom: 4 }}>Deneme Süresi</label>
              <select value={newTrialDays} onChange={e => setNewTrialDays(Number(e.target.value))} style={{ ...inputStyle, maxWidth: 220 }}>
                <option value={7}>7 gün</option>
                <option value={14}>14 gün</option>
                <option value={30}>30 gün (varsayılan)</option>
              </select>
            </div>
          )}
          {addErr && <p style={{ fontSize: 12, color: '#c0392b', margin: '0 0 10px' }}>{addErr}</p>}
          <button type="submit" style={{ padding: '8px 16px', borderRadius: 8, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer' }}>Kullanıcı ekle</button>
        </form>
      </div>
      )}
      {!isSuperAdmin && (
        <p style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #eee', fontSize: 12.5, color: T.textSoft }}>
          Yeni personel eklemek için lütfen bizimle WhatsApp üzerinden iletişime geçin.
        </p>
      )}
    </div>
  )
}

function ChartLegend({ items }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 8, fontSize: 12, color: T.textSoft }}>
      {items.map(it => (
        <span key={it.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: it.color }} />{it.label}
        </span>
      ))}
    </div>
  )
}

function ResultBarChart({ leads }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  const counts = useMemo(() => { const c = {}; RESULTS.forEach(r => c[r] = 0); leads.forEach(l => { const result = isWaitingAppointmentResult(l.result) ? WAITING_APPOINTMENT_RESULT : l.result; if (c[result] !== undefined) c[result]++ }); return c }, [leads])
  useEffect(() => {
    if (chartRef.current) chartRef.current.destroy()
    chartRef.current = new Chart(ref.current, {
      type: 'bar',
      data: { labels: RESULTS, datasets: [{ label: 'Lead sayısı', data: RESULTS.map(r => counts[r]), backgroundColor: RESULTS.map(r => RESULT_HEX[r]) }] },
      options: {
        responsive: true, maintainAspectRatio: false, indexAxis: 'y',
        plugins: { legend: { display: false } },
        scales: { x: { beginAtZero: true, ticks: { precision: 0 } }, y: { ticks: { font: { size: 12 } } } }
      }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [counts])
  return <div style={{ position: 'relative', width: '100%', height: 240 }}><canvas ref={ref} /></div>
}

function ChannelPieChart({ leads }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  const counts = useMemo(() => { const c = {}; CHANNELS.forEach(ch => c[ch] = 0); leads.forEach(l => { if (c[l.channel] !== undefined) c[l.channel]++ }); return c }, [leads])
  const total = CHANNELS.reduce((s, c) => s + counts[c], 0)
  useEffect(() => {
    if (chartRef.current) chartRef.current.destroy()
    chartRef.current = new Chart(ref.current, {
      type: 'doughnut',
      data: { labels: CHANNELS, datasets: [{ data: CHANNELS.map(c => counts[c]), backgroundColor: CHANNELS.map(c => CHANNEL_HEX[c]) }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [counts])
  const legendItems = CHANNELS.map(c => ({ label: `${c} ${total ? Math.round((counts[c] / total) * 100) : 0}%`, color: CHANNEL_HEX[c] }))
  return (
    <div>
      <ChartLegend items={legendItems} />
      <div style={{ position: 'relative', width: '100%', height: 220 }}><canvas ref={ref} /></div>
    </div>
  )
}

function RevenueByServiceChart({ leads, services }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  const serviceNames = useMemo(() => {
    const configured = (services || []).map(service => service.name)
    const usedInPeriod = leads.map(lead => lead.service).filter(Boolean)
    return [...new Set([...configured, ...usedInPeriod])]
  }, [services, leads])
  const sums = useMemo(() => {
    const s = {}; serviceNames.forEach(sv => s[sv] = 0)
    leads.forEach(l => { if (l.result === 'Müşteri oldu' && l.sale_amount != null && s[l.service] !== undefined) s[l.service] += Number(l.sale_amount) })
    return s
  }, [leads, serviceNames])
  useEffect(() => {
    if (serviceNames.length === 0) return
    if (chartRef.current) chartRef.current.destroy()
    chartRef.current = new Chart(ref.current, {
      type: 'bar',
      data: { labels: serviceNames, datasets: [{ label: 'Ciro (TL)', data: serviceNames.map(s => sums[s]), backgroundColor: serviceNames.map((_, i) => SERVICE_COLOR_PALETTE[i % SERVICE_COLOR_PALETTE.length]) }] },
      options: { responsive: true, maintainAspectRatio: false, indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true } } }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [sums, serviceNames])
  if (serviceNames.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>Bu dönem için hizmet bazında ciro verisi yok.</p>
  return <div style={{ position: 'relative', width: '100%', height: 200 }}><canvas ref={ref} /></div>
}

function calendarDayKey(value) {
  return reportingDayKey(value)
}


function MessageMatchReport({ audit }) {
  if (!audit || !audit.hasMetaData) return null

  return (
    <div style={{ ...cardStyle, padding: '1.25rem', marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <p style={{ fontWeight: 750, fontSize: 16, color: T.text, margin: '0 0 4px' }}>Mesaj–kayıt farkı kontrolü</p>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: 0 }}>Meta mesaj sayısı ile organik dahil tüm panel kayıtları günlük olarak karşılaştırılır.</p>
        </div>
        <span style={{ padding: '6px 10px', borderRadius: 999, background: audit.gap > 0 ? '#FFF7E8' : '#F4F5F8', color: audit.gap > 0 ? T.orange : T.textSoft, fontSize: 12, fontWeight: 750 }}>
          {audit.gap > 0 ? `${audit.gap} sayısal fark · kontrol gerekli` : 'Pozitif günlük fark görünmüyor'}
        </span>
      </div>
      <p style={{ fontSize: 12, color: T.textSoft, background: '#F7F8FB', borderRadius: 9, padding: '10px 12px', margin: '0 0 14px', lineHeight: 1.6 }}>Bu sayı kesin kayıp müşteri veya eksik kayıt sayısı değildir; kişi bazında eşleştirme yapılmaz. Tekrarlayan mesajlar, farklı gün girilen kayıtlar ve organik başvurular fark oluşturabilir. Kontrol farkı, mesaj sayısının kayıt sayısından fazla olduğu günlerdeki farkların toplamıdır; bir gündeki fazla kayıt başka günün farkını kapatmaz.</p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginBottom: audit.issues.length ? 16 : 0 }}>
        {[
          ['Meta mesaj sayısı', audit.messages, T.primary],
          ['Panel kayıtları (tüm kaynaklar)', audit.records, T.text],
          ['Kontrol edilmesi gereken fark', audit.gap, audit.gap > 0 ? T.orange : T.textSoft],
          ['Sayısal kayıt / mesaj oranı', audit.ratio == null ? '—' : `%${audit.ratio}`, T.textSoft],
        ].map(([label, value, color]) => (
          <div key={label} style={{ border: `1px solid ${T.border}`, background: '#FCFCFD', borderRadius: 11, padding: '11px 12px' }}>
            <div style={{ fontSize: 11, color: T.textSoft, fontWeight: 700 }}>{label}</div>
            <div style={{ color, fontWeight: 800, fontSize: 22, marginTop: 3 }}>{value}</div>
          </div>
        ))}
      </div>

      {audit.issues.length > 0 && (
        <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: 8 }}>
          <p style={{ fontSize: 12, color: T.textSoft, fontWeight: 700, margin: '8px 0 4px' }}>KONTROL GEREKTİREN GÜNLER</p>
          {audit.issues.slice(0, 5).map(row => (
            <div key={row.day} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: `1px solid ${T.border}`, fontSize: 13 }}>
              <span style={{ color: T.text, fontWeight: 700 }}>{new Date(`${row.day}T12:00:00`).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' })}</span>
              <span style={{ color: T.textSoft, textAlign: 'right' }}>Meta: {row.messages} · Kayıt: {row.records}{row.manualAdjustment ? ` (${row.manualAdjustment > 0 ? '+' : ''}${row.manualAdjustment} manuel)` : ''}</span>
              <span style={{ color: T.orange, fontWeight: 750, whiteSpace: 'nowrap' }}>{row.gap} fark</span>
            </div>
          ))}
          {audit.issues.length > 5 && <p style={{ fontSize: 12, color: T.textSoft, margin: '10px 0 0' }}>Ayrıca {audit.issues.length - 5} gün daha kontrol gerektiriyor.</p>}
        </div>
      )}
      <p style={{ fontSize: 11.5, color: T.textFaint, margin: '12px 0 0' }}>Oran eşleşme veya satış dönüşümü değildir; %100 üzerinde olabilir. Manuel düzeltmeler varsa oran ve fark hesabına dahil edilir, ham panel kayıt sayısını değiştirmez.</p>
    </div>
  )
}

function SalesDateNotice({ sales }) {
  const legacyCount = summarizeSales(sales).legacyCount
  if (!legacyCount) return null
  return <p role="note" style={{ fontSize: 12, color: '#8B651C', background: '#FFF8EA', border: '1px solid #EFE0BA', borderRadius: 10, padding: '10px 12px', lineHeight: 1.6, margin: '0 0 16px' }}>{legacyCount} eski satışın gerçek tarihi henüz doğrulanmamış. Bu satışlar önceki hesapla uyumlu olarak kayıt tarihine göre cirolara dahil edilir. Detay ekranından gerçek satış günü seçildiğinde doğru döneme taşınır; not eklemek tarihi değiştirmez.</p>
}

function dateInputValue(date) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function ReportMetricCard({ icon, label, value, detail, color }) {
  return (
    <div style={{ ...cardStyle, padding: '14px 15px', minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        <span style={{ fontSize: 11.5, color: T.textSoft, fontWeight: 750 }}>{label}</span>
        <span style={{ width: 29, height: 29, display: 'grid', placeItems: 'center', borderRadius: 9, background: `${color}16`, color }}>{icon}</span>
      </div>
      <div style={{ color: T.text, fontWeight: 800, fontSize: 22, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div>
      <div style={{ color: T.textFaint, fontSize: 11.5, marginTop: 5, minHeight: 15 }}>{detail}</div>
    </div>
  )
}

function MetaMessageBreakdownRows({ breakdown, ready = true }) {
  const rows = [
    { key: 'dm', label: 'DM kampanyası', value: breakdown?.dm || 0, color: '#7257E8' },
    { key: 'profile', label: 'Profil ziyareti reklamı', value: breakdown?.profile || 0, color: '#2F7FD1' },
    { key: 'other', label: 'Diğer Meta kampanyaları', value: breakdown?.other || 0, color: '#7A8497' },
    { key: 'unclassified', label: 'Ayrıştırılmamış eski veri', value: breakdown?.unclassified || 0, color: '#B47808' },
  ].filter(row => ['dm', 'profile'].includes(row.key) || row.value > 0)
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 8 }}>
      {rows.map(row => (
        <div key={row.key} style={{ borderLeft: `3px solid ${row.color}`, background: '#F8F9FC', borderRadius: 8, padding: '9px 10px', minWidth: 0 }}>
          <div style={{ color: T.textSoft, fontSize: 10.5, fontWeight: 700, lineHeight: 1.25 }}>{row.label}</div>
          <div style={{ color: row.color, fontSize: 18, fontWeight: 850, marginTop: 3 }}>{ready ? row.value : '—'}</div>
        </div>
      ))}
    </div>
  )
}

function MetaMessageBreakdownCard({ breakdown, ready, provisional }) {
  return (
    <div style={{ ...cardStyle, padding: '13px 15px', marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 10 }}>
        <div>
          <p style={{ color: T.text, fontSize: 13.5, fontWeight: 800, margin: '0 0 3px' }}>Meta mesaj dağılımı</p>
          <p style={{ color: T.textSoft, fontSize: 11.5, margin: 0 }}>Toplam mesaj değişmez; hangi reklam türünün konuşma başlattığı gösterilir.</p>
        </div>
        <span style={{ color: T.primary, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap' }}>{ready ? `${breakdown.total} toplam` : 'Veri doğrulanmadı'}</span>
      </div>
      <MetaMessageBreakdownRows breakdown={breakdown} ready={ready} />
      {ready && breakdown.unclassified > 0 && <p style={{ color: '#8B651C', background: '#FFF8EA', borderRadius: 8, padding: '8px 10px', fontSize: 11, margin: '9px 0 0' }}>Ayrıştırılmamış sayı, güncellemeden önce çekilmiş günlere aittir. İlgili tarih aralığını yeniden çektiğinizde DM ve profil kırılımına taşınır.</p>}
      {ready && provisional && <p style={{ color: T.textFaint, fontSize: 10.5, margin: '8px 0 0' }}>Bugünkü sonuçlar gün içinde değişebilir.</p>}
    </div>
  )
}

function ReportFunnel({ metrics }) {
  const stages = [
    { label: 'Meta mesaj', value: metrics.messages, color: '#7C5CFC' },
    { label: 'Sistem kaydı', value: metrics.records, color: '#4D8CE3' },
    { label: 'Randevu', value: metrics.appointments, color: '#E5A536' },
    { label: 'Satış', value: metrics.sales, color: T.green },
  ]
  const maxValue = Math.max(...stages.map(stage => stage.value), 1)

  return (
    <div>
      <p style={{ fontSize: 14, color: T.text, margin: '0 0 4px', fontWeight: 750 }}>Satış hunisi</p>
      <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 16px' }}>Kayıt açılışı, randevu ve satış kendi gerçekleşme tarihine göre seçili döneme yazılır.</p>
      <div style={{ display: 'grid', gap: 13 }}>
        {stages.map(stage => (
          <div key={stage.label}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5, marginBottom: 6 }}>
              <span style={{ color: T.textSoft, fontWeight: 650 }}>{stage.label}</span>
              <span style={{ color: T.text, fontWeight: 800 }}>{stage.value ?? '—'}</span>
            </div>
            <div style={{ height: 8, borderRadius: 999, background: '#EEF0F5', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${stage.value == null ? 0 : Math.max(4, (stage.value / maxValue) * 100)}%`, borderRadius: 'inherit', background: stage.color, transition: 'width .25s ease' }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function monthInputValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function monthlyReportWindow(monthValue) {
  const match = String(monthValue || '').match(/^(\d{4})-(\d{2})$/)
  const fallback = new Date(`${turkeyDateString()}T12:00:00`)
  const year = match ? Number(match[1]) : fallback.getFullYear()
  const monthIndex = match ? Number(match[2]) - 1 : fallback.getMonth()
  const startDate = new Date(year, monthIndex, 1)
  const endDate = new Date(year, monthIndex + 1, 1)
  const previousStartDate = new Date(year, monthIndex - 1, 1)
  return {
    start: turkeyDayStart(dateInputValue(startDate)),
    end: turkeyDayStart(dateInputValue(endDate)),
    previousStart: turkeyDayStart(dateInputValue(previousStartDate)),
    previousEnd: turkeyDayStart(dateInputValue(startDate)),
    label: startDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }),
    previousLabel: previousStartDate.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }),
  }
}

function buildMonthlyReportMetrics(leads, adsData, start, end) {
  const periodLeads = leads.filter(lead => isInReportPeriod(lead.date, start, end))
  const periodAppointments = appointmentsInPeriod(leads, start, end)
  const metaAppointments = periodAppointments.filter(isMetaLead)
  const periodSales = salesInPeriod(leads, start, end)
  const periodAds = adsData.filter(ad => isInReportPeriod(ad.date, start, end))
  const metaAds = periodAds.filter(ad => ad.channel === 'Meta (Otomatik)')
  const messages = metaAds.reduce((sum, ad) => sum + (Number(ad.messages) || 0), 0)
  const metaSpend = metaAds.reduce((sum, ad) => sum + (Number(ad.spend) || 0), 0)
  const arrived = periodAppointments.filter(lead => ['Satın almadı', 'Müşteri oldu'].includes(lead.result))
  const noShow = periodAppointments.filter(lead => lead.result === 'Randevuya gelmedi')
  const notBought = periodAppointments.filter(lead => lead.result === 'Satın almadı')
  const noResponse = periodLeads.filter(lead => lead.result === 'Cevap yazıldı, müşteriden dönüş gelmedi')
  const sales = summarizeSales(periodSales)
  const serviceRevenue = new Map()
  periodSales.forEach(lead => {
    const service = lead.service || 'Belirtilmemiş'
    serviceRevenue.set(service, (serviceRevenue.get(service) || 0) + (Number(lead.sale_amount) || 0))
  })
  const services = [...serviceRevenue.entries()]
    .map(([name, revenue]) => ({ name, revenue }))
    .sort((a, b) => b.revenue - a.revenue)
  return {
    periodLeads, periodSales, periodAds, records: periodLeads.length,
    messages, metaSpend, appointments: periodAppointments.length, arrived: arrived.length,
    metaSales: sales.metaSalesCount, sales: sales.count, revenue: sales.revenue,
    avgTicket: sales.avgTicket, roas: metaSpend > 0 ? sales.metaRevenue / metaSpend : null,
    noShow: noShow.length, notBought: notBought.length, noResponse: noResponse.length,
    appointmentRate: messages > 0 ? Math.round((metaAppointments.length / messages) * 100) : null,
    salesRate: messages > 0 ? Math.round((sales.metaSalesCount / messages) * 100) : null,
    noShowRate: periodAppointments.length > 0 ? Math.round((noShow.length / periodAppointments.length) * 100) : 0,
    services,
  }
}

function reportChangeLabel(current, previous, suffix = '') {
  const change = relativePercentChange(current, previous)
  if (change == null) return current > 0 && previous === 0 ? 'Yeni sonuç' : 'Karşılaştırma yok'
  if (change === 0) return 'Değişmedi'
  return `${change > 0 ? '↑' : '↓'} %${Math.abs(change)}${suffix}`
}

function escapeReportHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[character]))
}

function MonthlyPerformanceReport({ leads, adsData, isMobile, canExport, scopeLabel, metaHealth, metaBranches, adsError }) {
  const today = new Date(`${turkeyDateString()}T12:00:00`)
  const defaultMonth = monthInputValue(new Date(today.getFullYear(), today.getMonth() - 1, 1))
  const currentMonth = monthInputValue(today)
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth)
  const [printError, setPrintError] = useState('')
  const period = useMemo(() => monthlyReportWindow(selectedMonth), [selectedMonth])
  const metrics = useMemo(() => buildMonthlyReportMetrics(leads, adsData, period.start, period.end), [leads, adsData, period])
  const previous = useMemo(() => buildMonthlyReportMetrics(leads, adsData, period.previousStart, period.previousEnd), [leads, adsData, period])
  const metaReport = metaPeriodHealth({ health: metaHealth, branches: metaBranches, ads: adsData, start: period.start, end: period.end, adsError })
  const previousMetaReport = metaPeriodHealth({ health: metaHealth, branches: metaBranches, ads: adsData, start: period.previousStart, end: period.previousEnd, adsError })
  const isCurrentMonth = selectedMonth === currentMonth
  const maxServiceRevenue = Math.max(...metrics.services.map(service => service.revenue), 1)
  const comparisonRows = [
    { label: 'Ciro', current: fmtTL(metrics.revenue), previous: fmtTL(previous.revenue), change: reportChangeLabel(metrics.revenue, previous.revenue), positive: metrics.revenue >= previous.revenue },
    { label: 'Randevu', current: metrics.appointments, previous: previous.appointments, change: reportChangeLabel(metrics.appointments, previous.appointments), positive: metrics.appointments >= previous.appointments },
    { label: 'Satış', current: metrics.sales, previous: previous.sales, change: reportChangeLabel(metrics.sales, previous.sales), positive: metrics.sales >= previous.sales },
    { label: 'Meta ROAS', current: metaReport.ready && metrics.roas != null ? `${metrics.roas.toFixed(1)}x` : '—', previous: previousMetaReport.ready && previous.roas != null ? `${previous.roas.toFixed(1)}x` : '—', change: metaReport.ready && previousMetaReport.ready && metrics.roas != null && previous.roas != null ? reportChangeLabel(metrics.roas, previous.roas) : 'Meta verisi eksik', positive: metrics.roas != null && previous.roas != null && metrics.roas >= previous.roas },
  ]
  const funnel = [
    { label: 'Meta mesaj', value: metaReport.ready ? metrics.messages : null, color: '#7257E8' },
    { label: 'Randevu', value: metrics.appointments, color: '#377BD1' },
    { label: 'Geldi', value: metrics.arrived, color: '#20936F' },
    { label: 'Satış', value: metrics.sales, color: '#B47808' },
  ]
  const funnelMax = Math.max(...funnel.map(item => item.value || 0), 1)

  function printReport() {
    setPrintError('')
    const reportWindow = window.open('', '_blank', 'width=980,height=760')
    if (!reportWindow) {
      setPrintError('Rapor penceresi açılamadı. Tarayıcıdaki açılır pencere engelini kaldırıp tekrar deneyin.')
      return
    }
    reportWindow.opener = null
    const metricCards = [
      ['Toplam ciro', fmtTL(metrics.revenue), reportChangeLabel(metrics.revenue, previous.revenue)],
      ['Ortalama satış', fmtTL(metrics.avgTicket), `${metrics.sales} satış`],
      ['Meta ROAS', metaReport.ready && metrics.roas != null ? `${metrics.roas.toFixed(1)}x` : '—', metaReport.ready ? `${fmtTL(metrics.metaSpend)} harcama` : 'Meta verisi eksik'],
      ['Randevu', metrics.appointments, metaReport.ready && metrics.appointmentRate != null ? `Mesajdan %${metrics.appointmentRate}` : `${metrics.records} kayıt`],
    ].map(([label, value, detail]) => `<div class="metric"><span>${escapeReportHtml(label)}</span><strong>${escapeReportHtml(value)}</strong><small>${escapeReportHtml(detail)}</small></div>`).join('')
    const comparisonHtml = comparisonRows.map(row => `<tr><td>${escapeReportHtml(row.label)}</td><td>${escapeReportHtml(row.current)}</td><td>${escapeReportHtml(row.previous)}</td><td class="${row.positive ? 'good' : 'warn'}">${escapeReportHtml(row.change)}</td></tr>`).join('')
    const funnelHtml = funnel.map(item => `<div class="bar-row"><div><span>${escapeReportHtml(item.label)}</span><b>${item.value == null ? '—' : escapeReportHtml(item.value)}</b></div><i><em style="width:${item.value == null ? 0 : Math.max(3, (item.value / funnelMax) * 100)}%;background:${item.color}"></em></i></div>`).join('')
    const serviceHtml = metrics.services.length
      ? metrics.services.slice(0, 6).map(service => `<div class="bar-row"><div><span>${escapeReportHtml(service.name)}</span><b>${escapeReportHtml(fmtTL(service.revenue))}</b></div><i><em style="width:${Math.max(3, (service.revenue / maxServiceRevenue) * 100)}%;background:#D4537E"></em></i></div>`).join('')
      : '<p class="empty">Bu ay için hizmet bazında satış verisi yok.</p>'
    reportWindow.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${escapeReportHtml(scopeLabel)} - ${escapeReportHtml(period.label)} performans raporu</title><style>
      @page{size:A4;margin:12mm}*{box-sizing:border-box}body{margin:0;color:#17233A;font-family:Inter,Arial,sans-serif;background:#fff}header{padding:22px 24px;border-radius:18px;background:linear-gradient(135deg,#182640,#29385A);color:#fff}header small{display:block;opacity:.72;font-weight:700;letter-spacing:.08em;text-transform:uppercase}header h1{margin:8px 0 4px;font-size:26px}header p{margin:0;opacity:.78}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0}.metric{border:1px solid #E3E6EC;border-radius:13px;padding:13px;background:#FBFBFD}.metric span,.metric small{display:block;color:#6A758A;font-size:10px;font-weight:700}.metric strong{display:block;margin:7px 0 5px;font-size:20px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.box{border:1px solid #E3E6EC;border-radius:14px;padding:15px;break-inside:avoid}.box h2{margin:0 0 3px;font-size:15px}.box>p{margin:0 0 13px;color:#6A758A;font-size:10px}.bar-row{margin:0 0 12px}.bar-row>div{display:flex;justify-content:space-between;gap:12px;font-size:11px;margin-bottom:5px}.bar-row i{display:block;height:7px;border-radius:99px;background:#EDF0F5;overflow:hidden}.bar-row em{display:block;height:100%;border-radius:99px}table{width:100%;border-collapse:collapse;font-size:11px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #ECEEF2}th{color:#6A758A;font-size:9px;text-transform:uppercase}.good{color:#16765D;font-weight:800}.warn{color:#B04A45;font-weight:800}.losses{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.loss{padding:10px;border-radius:10px;background:#FFF4F1}.loss b{display:block;font-size:18px;color:#B04A45}.loss span{font-size:9px;color:#6A758A}.note{margin-top:12px;padding:11px 13px;border-radius:12px;background:#F2F0FF;color:#5646A9;font-size:10px;line-height:1.45}.empty{font-size:11px;color:#6A758A}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media(max-width:700px){.metrics,.grid{grid-template-columns:1fr 1fr}}
    </style></head><body><header><small>Müşteri Takip · Aylık Performans</small><h1>${escapeReportHtml(scopeLabel)}</h1><p>${escapeReportHtml(period.label)}${isCurrentMonth ? ' · Devam eden ay, sonuçlar geçicidir' : ''}</p></header><section class="metrics">${metricCards}</section><section class="grid"><article class="box"><h2>Satış hunisi</h2><p>Her adım kendi gerçekleşme tarihine göre</p>${funnelHtml}</article><article class="box"><h2>Önceki ay karşılaştırması</h2><p>${escapeReportHtml(period.previousLabel)} ile karşılaştırma</p><table><thead><tr><th>Gösterge</th><th>Bu ay</th><th>Önceki</th><th>Değişim</th></tr></thead><tbody>${comparisonHtml}</tbody></table></article><article class="box"><h2>Hizmete göre ciro</h2><p>Satış tarihine göre en güçlü hizmetler</p>${serviceHtml}</article><article class="box"><h2>Kayıp analizi</h2><p>Randevu kayıpları randevu tarihine göre</p><div class="losses"><div class="loss"><b>${metrics.noShow}</b><span>Randevuya gelmedi</span></div><div class="loss"><b>${metrics.notBought}</b><span>Geldi, satın almadı</span></div><div class="loss"><b>${metrics.noResponse}</b><span>Cevap alınamadı</span></div></div><div class="note">Sistem kaydı ve cevapsız sonuç kayıt açılış tarihine; randevu kayıpları randevu tarihine; satış ve ciro satış tarihine göre hazırlanır. Meta göstergeleri yalnızca dönem verisi doğrulandığında gösterilir.</div></article></section></body></html>`)
    reportWindow.document.close()
    reportWindow.focus()
    window.setTimeout(() => reportWindow.print(), 250)
  }

  return (
    <section style={{ ...cardStyle, padding: isMobile ? '1rem' : '1.25rem', marginBottom: 18, borderColor: '#DCD6FF', background: 'linear-gradient(135deg, #FFFFFF 0%, #FAF9FF 100%)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'flex-start', flexDirection: isMobile ? 'column' : 'row', gap: 14, marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 11, alignItems: 'flex-start' }}>
          <span style={{ width: 39, height: 39, borderRadius: 12, background: T.primaryLight, color: T.primary, display: 'grid', placeItems: 'center', flex: '0 0 auto' }}><BarChart3 size={19} /></span>
          <div><h2 style={{ fontSize: 17, color: T.text, margin: '0 0 4px', fontWeight: 800 }}>Aylık Performans Raporu</h2><p style={{ color: T.textSoft, fontSize: 12.5, margin: 0 }}>Ayı seçin; grafikli raporu inceleyin veya PDF olarak kaydedin.</p></div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input aria-label="Rapor ayı" type="month" max={currentMonth} value={selectedMonth} onChange={event => setSelectedMonth(event.target.value)} style={{ ...inputStyle, padding: '8px 10px', fontSize: 12.5 }} />
          {canExport && <button type="button" onClick={printReport} style={{ border: 'none', background: T.primary, color: '#fff', borderRadius: 10, padding: '9px 13px', display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 800, cursor: 'pointer' }}><Printer size={15} /> PDF / yazdır</button>}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 13 }}><strong style={{ color: T.text, fontSize: 13 }}>{scopeLabel}</strong><span style={{ color: T.textFaint }}>·</span><span style={{ color: T.textSoft, fontSize: 12.5 }}>{period.label}</span><span style={{ padding: '4px 8px', borderRadius: 999, background: isCurrentMonth ? '#FFF4E1' : '#EAF7F2', color: isCurrentMonth ? '#9A6500' : T.green, fontSize: 10.5, fontWeight: 800 }}>{isCurrentMonth ? 'Devam eden ay' : 'Tamamlanmış ay'}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))', gap: 9, marginBottom: 14 }}>
        {[
          ['Ciro', fmtTL(metrics.revenue), reportChangeLabel(metrics.revenue, previous.revenue)],
          ['Ortalama satış', fmtTL(metrics.avgTicket), `${metrics.sales} satış`],
          ['Meta ROAS', metaReport.ready && metrics.roas != null ? `${metrics.roas.toFixed(1)}x` : '—', metaReport.ready ? `${fmtTL(metrics.metaSpend)} harcama` : 'Meta verisi eksik'],
          ['Randevu', metrics.appointments, metaReport.ready && metrics.appointmentRate != null ? `Mesajdan %${metrics.appointmentRate}` : `${metrics.records} kayıt`],
        ].map(([label, value, detail]) => <div key={label} style={{ border: `1px solid ${T.border}`, background: '#fff', borderRadius: 11, padding: '11px 12px', minWidth: 0 }}><div style={{ color: T.textFaint, fontSize: 10.5, fontWeight: 750 }}>{label}</div><div style={{ color: T.text, fontSize: 19, fontWeight: 850, margin: '5px 0 3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</div><div style={{ color: T.textSoft, fontSize: 10.5 }}>{detail}</div></div>)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 13 }}>
        <div style={{ border: `1px solid ${T.border}`, background: '#fff', borderRadius: 12, padding: 13 }}><div style={{ fontSize: 12.5, color: T.text, fontWeight: 800, marginBottom: 11 }}>Satış hunisi</div>{funnel.map(item => <div key={item.label} style={{ marginBottom: 9 }}><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}><span style={{ color: T.textSoft }}>{item.label}</span><strong style={{ color: T.text }}>{item.value == null ? '—' : item.value}</strong></div><div style={{ height: 6, background: '#EDF0F5', borderRadius: 999, overflow: 'hidden' }}><div style={{ height: '100%', width: `${item.value == null ? 0 : Math.max(3, (item.value / funnelMax) * 100)}%`, background: item.color, borderRadius: 999 }} /></div></div>)}</div>
        <div style={{ border: `1px solid ${T.border}`, background: '#fff', borderRadius: 12, padding: 13 }}><div style={{ fontSize: 12.5, color: T.text, fontWeight: 800, marginBottom: 8 }}>Önceki aya göre</div>{comparisonRows.map(row => <div key={row.label} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: `1px solid ${T.border}`, fontSize: 11.5 }}><span style={{ color: T.textSoft }}>{row.label}</span><strong style={{ color: T.text }}>{row.current}</strong><span style={{ color: row.positive ? T.green : '#B84C48', fontWeight: 800, minWidth: 76, textAlign: 'right' }}>{row.change}</span></div>)}</div>
      </div>
      {metrics.services.length > 0 && <div style={{ marginTop: 13, border: `1px solid ${T.border}`, background: '#fff', borderRadius: 12, padding: 13 }}><div style={{ fontSize: 12.5, color: T.text, fontWeight: 800, marginBottom: 10 }}>Hizmete göre ciro</div>{metrics.services.slice(0, 5).map(service => <div key={service.name} style={{ marginBottom: 9 }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: T.textSoft, fontSize: 11, marginBottom: 4 }}><span>{service.name}</span><strong style={{ color: T.text }}>{fmtTL(service.revenue)}</strong></div><div style={{ height: 6, background: '#EDF0F5', borderRadius: 999, overflow: 'hidden' }}><div style={{ width: `${Math.max(3, (service.revenue / maxServiceRevenue) * 100)}%`, height: '100%', background: '#D4537E', borderRadius: 999 }} /></div></div>)}</div>}
      {printError && <p role="alert" style={{ color: '#B42318', fontSize: 12, margin: '12px 0 0' }}>{printError}</p>}
      {!canExport && <p style={{ color: T.textFaint, fontSize: 11.5, margin: '12px 0 0' }}>PDF kaydetme yetkisi için dışa aktarma izni gerekir.</p>}
    </section>
  )
}

function ReportsDashboard({ leads, adsData, services, isMobile, canExport, branchName, showBranch, reportScopeLabel = 'Seçili şube', metaHealth, metaBranches, adsError, onReviewMeta }) {
  const now = new Date(`${turkeyDateString()}T12:00:00`)
  const [range, setRange] = useState('this_month')
  const [customStart, setCustomStart] = useState(() => dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [customEnd, setCustomEnd] = useState(() => dateInputValue(now))

  const period = useMemo(() => {
    const today = new Date(`${turkeyDateString()}T12:00:00`)
    const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
    const previousMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const previousMonthEnd = new Date(today.getFullYear(), today.getMonth(), 1)
    const lastThirtyStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)
    const windowFor = (start, end, label) => ({ start: turkeyDayStart(dateInputValue(start)), end: turkeyDayStart(dateInputValue(end)), label })
    const formatted = (start, end) => {
      const lastIncludedDay = new Date(end.getTime() - 1)
      const sameMonth = start.getFullYear() === lastIncludedDay.getFullYear() && start.getMonth() === lastIncludedDay.getMonth()
      if (sameMonth) return `${start.getDate()}–${lastIncludedDay.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}`
      return `${start.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} – ${lastIncludedDay.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' })}`
    }
    if (range === 'last_month') return windowFor(previousMonthStart, previousMonthEnd, previousMonthStart.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }))
    if (range === 'last_30') return windowFor(lastThirtyStart, endOfToday, 'Son 30 gün')
    if (range === 'custom') {
      const start = customStart ? new Date(`${customStart}T00:00:00`) : monthStart
      const end = customEnd ? new Date(`${customEnd}T00:00:00`) : endOfToday
      const safeEnd = customEnd && end >= start ? new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1) : endOfToday
      return windowFor(start, safeEnd, formatted(start, safeEnd))
    }
    return windowFor(monthStart, endOfToday, today.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' }))
  }, [range, customStart, customEnd])

  const periodLeads = useMemo(() => leads.filter(lead => isInReportPeriod(lead.date, period.start, period.end)), [leads, period])
  const periodAppointments = useMemo(() => appointmentsInPeriod(leads, period.start, period.end), [leads, period])
  const periodSales = useMemo(() => salesInPeriod(leads, period.start, period.end), [leads, period])
  const periodAds = useMemo(() => adsData.filter(ad => isInReportPeriod(ad.date, period.start, period.end)), [adsData, period])
  const metaReport = metaPeriodHealth({ health: metaHealth, branches: metaBranches, ads: adsData, start: period.start, end: period.end, adsError })
  const campaignMessages = useMemo(() => metaMessageBreakdown({ health: metaHealth, branches: metaBranches, start: period.start, end: period.end }), [metaHealth, metaBranches, period])
  const messageAudit = useMemo(() => buildMessageComparison(periodAds, periodLeads), [periodAds, periodLeads])
  const exportLeads = useMemo(() => {
    const includedIds = new Set([...periodLeads, ...periodSales].map(lead => lead.id))
    return leads.filter(lead => includedIds.has(lead.id))
  }, [leads, periodLeads, periodSales])

  const metrics = useMemo(() => {
    const spend = periodAds.reduce((sum, ad) => sum + (Number(ad.spend) || 0), 0)
    const metaAds = periodAds.filter(ad => ad.channel === 'Meta (Otomatik)')
    const messages = metaAds.reduce((sum, ad) => sum + (Number(ad.messages) || 0), 0)
    const metaSpend = metaAds.reduce((sum, ad) => sum + (Number(ad.spend) || 0), 0)
    const summary = summarizeSales(periodSales)
    return { spend, messages, records: periodLeads.length, appointments: periodAppointments.length, sales: summary.count,
      revenue: summary.revenue, metaSpend, roas: metaSpend > 0 ? (summary.metaRevenue / metaSpend).toFixed(1) : '—' }
  }, [periodAds, periodAppointments, periodLeads, periodSales])

  const insights = useMemo(() => {
    const servicesByRevenue = {}
    periodSales.forEach(lead => {
      const service = lead.service || 'Belirtilmemiş'
      servicesByRevenue[service] = (servicesByRevenue[service] || 0) + (Number(lead.sale_amount) || 0)
    })
    const [topService, topRevenue] = Object.entries(servicesByRevenue).sort((a, b) => b[1] - a[1])[0] || []
    const channelsByMessages = {}
    periodAds.forEach(ad => { channelsByMessages[ad.channel || 'Meta'] = (channelsByMessages[ad.channel || 'Meta'] || 0) + (Number(ad.messages) || 0) })
    const [topChannel, topMessages] = Object.entries(channelsByMessages).sort((a, b) => b[1] - a[1])[0] || []
    return { topService, topRevenue, topChannel, topMessages }
  }, [periodSales, periodAds])

  const optionStyle = (active) => ({
    border: `1px solid ${active ? T.primary : T.border}`, background: active ? T.primaryLight : '#fff', color: active ? T.primary : T.textSoft,
    borderRadius: 9, padding: '8px 11px', fontSize: 12, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap'
  })
  const visibleServices = useMemo(() => {
    const configured = (services || []).map(service => service.name)
    const used = periodSales.map(lead => lead.service).filter(Boolean)
    return [...new Set([...configured, ...used])].map(name => ({ name }))
  }, [services, periodSales])

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14, marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 23, fontWeight: 800, color: T.text, margin: '0 0 5px' }}>Raporlar</h1>
          <p style={{ margin: 0, color: T.textSoft, fontSize: 13.5 }}>Sistem kaydı açılış tarihine, randevu randevu tarihine, satış ve ciro satış tarihine göre hesaplanır.</p>
        </div>
        {canExport && <ExportButtons rows={leadsToExportRows(exportLeads, branchName, showBranch)} baseFilename={`rapor-${turkeyDateString()}`} sheetName="Rapor" />}
      </div>

      <MonthlyPerformanceReport
        leads={leads}
        adsData={adsData}
        isMobile={isMobile}
        canExport={canExport}
        scopeLabel={reportScopeLabel}
        metaHealth={metaHealth}
        metaBranches={metaBranches}
        adsError={adsError}
      />

      <div style={{ ...cardStyle, padding: '12px', marginBottom: 16, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        {[
          ['this_month', 'Bu ay'], ['last_month', 'Geçen ay'], ['last_30', 'Son 30 gün'], ['custom', 'Özel tarih'],
        ].map(([key, label]) => <button type="button" key={key} onClick={() => setRange(key)} style={optionStyle(range === key)}>{label}</button>)}
        {range === 'custom' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginLeft: 2 }}>
            <input aria-label="Başlangıç tarihi" type="date" value={customStart} onChange={event => setCustomStart(event.target.value)} style={{ ...inputStyle, padding: '7px 9px', fontSize: 12 }} />
            <span style={{ color: T.textFaint, fontSize: 12 }}>—</span>
            <input aria-label="Bitiş tarihi" type="date" value={customEnd} onChange={event => setCustomEnd(event.target.value)} style={{ ...inputStyle, padding: '7px 9px', fontSize: 12 }} />
          </div>
        )}
        <span style={{ marginLeft: 'auto', color: T.textFaint, fontSize: 12, fontWeight: 650 }}>{period.label}</span>
      </div>

      <MetaDataHealth report={metaReport} onReview={onReviewMeta} />
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(6, minmax(0, 1fr))', gap: 11, marginBottom: 16 }}>
        <ReportMetricCard icon={<Wallet size={15} />} label="Reklam harcaması" value={metaReport.ready ? fmtTL(metrics.spend) : '—'} detail={metaReport.ready ? (metaReport.provisional ? 'Bugün geçici' : 'Seçilen dönem') : 'Meta verisi eksik'} color={T.primary} />
        <ReportMetricCard icon={<MessageCircle size={15} />} label="Meta mesaj" value={metaReport.ready ? metrics.messages : '—'} detail={metaReport.ready ? 'Reklam kaynaklı' : 'Veri doğrulanmadı'} color="#8B5CF6" />
        <ReportMetricCard icon={<CalendarDays size={15} />} label="Randevu" value={metrics.appointments} detail={`${metrics.records} sistem kaydı`} color="#E5A536" />
        <ReportMetricCard icon={<ShoppingCart size={15} />} label="Satış" value={metrics.sales} detail="Bu dönemde gerçekleşen" color={T.green} />
        <ReportMetricCard icon={<TrendingUp size={15} />} label="Ciro" value={fmtTL(metrics.revenue)} detail="Satış tarihine göre" color="#2F7FD1" />
        <ReportMetricCard icon={<Megaphone size={15} />} label="Meta ROAS" value={!metaReport.ready || metrics.roas === '—' ? '—' : `${metrics.roas}x`} detail={!metaReport.ready ? 'Meta verisi eksik' : metrics.metaSpend === 0 ? 'Harcama yok; ROAS yok' : metaReport.provisional ? 'Bugün geçici' : 'Meta ciro / Meta harcama'} color="#A66B17" />
      </div>
      <MetaMessageBreakdownCard breakdown={campaignMessages} ready={metaReport.ready} provisional={metaReport.provisional} />

      <SalesDateNotice sales={periodSales} />

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '0.9fr 1.1fr', gap: 16, marginBottom: 16 }}>
        <div style={{ ...cardStyle, padding: '1.15rem' }}><ReportFunnel metrics={{ ...metrics, messages: metaReport.ready ? metrics.messages : null }} /></div>
        <div style={{ ...cardStyle, padding: '1.15rem' }}>
          <p style={{ fontSize: 14, color: T.text, margin: '0 0 4px', fontWeight: 750 }}>Dönem özeti</p>
          <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 16px' }}>Öne çıkan performans ve takip edilmesi gereken konu.</p>
          <div style={{ display: 'grid', gap: 13 }}>
            <div><div style={{ color: T.textFaint, fontSize: 11, fontWeight: 700 }}>EN ÇOK CİRO GETİREN HİZMET</div><div style={{ color: T.text, fontWeight: 750, fontSize: 14, marginTop: 3 }}>{insights.topService ? `${insights.topService} · ${fmtTL(insights.topRevenue)}` : 'Bu dönemde satış kaydı yok'}</div></div>
            <div><div style={{ color: T.textFaint, fontSize: 11, fontWeight: 700 }}>EN ÇOK MESAJ GETİREN KANAL</div><div style={{ color: T.text, fontWeight: 750, fontSize: 14, marginTop: 3 }}>{!metaReport.ready ? 'Meta verisi doğrulanmadan karşılaştırılamaz' : insights.topChannel ? `${insights.topChannel} · ${insights.topMessages} mesaj` : 'Bu dönemde reklam mesajı yok'}</div></div>
            <div style={{ padding: '10px 11px', borderRadius: 10, background: messageAudit.gap > 0 ? '#FFF7E8' : '#F4F5F8', color: messageAudit.gap > 0 ? T.orange : T.textSoft, fontSize: 12.5, fontWeight: 700 }}>
              {!metaReport.ready ? 'Meta verisi eksik; eksik veri üzerinden kayıp müşteri yorumu yapılmaz.' : !messageAudit.hasMetaData ? 'Bu dönemde Meta mesaj verisi bulunmuyor; mesaj–kayıt karşılaştırması yapılamıyor.' : messageAudit.gap > 0 ? `${messageAudit.gap} sayısal fark kontrol edilmeli; bu kesin kayıp müşteri sayısı değildir.` : 'Pozitif günlük fark görünmüyor; kişi bazında eşleşme anlamına gelmez.'}
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: (periodAds.length > 0 && !isMobile) ? '1fr 1fr' : '1fr', gap: 16 }}>
        <div style={{ ...cardStyle, padding: '1.15rem' }}>
          <p style={{ fontSize: 14, color: T.text, margin: '0 0 4px', fontWeight: 750 }}>Hizmete göre ciro</p>
          <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>Bu dönemde gerçekleşen satışların gelir karşılaştırması.</p>
          <RevenueByServiceChart leads={periodSales} services={visibleServices} />
        </div>
        {periodAds.length > 0 && (
          <div style={{ ...cardStyle, padding: '1.15rem' }}>
            <p style={{ fontSize: 14, color: T.text, margin: '0 0 4px', fontWeight: 750 }}>Günlük reklam harcaması</p>
            <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>{period.label} içindeki {metaReport.ready ? (metaReport.provisional ? 'bugünü geçici olan' : 'doğrulanmış') : 'eksik/doğrulanmamış'} harcama seyri.</p>
            <MonthlySpendChart adsData={periodAds} />
          </div>
        )}
      </div>

      {metaReport.ready && <MessageMatchReport audit={messageAudit} />}
    </div>
  )
}

function MonthlySpendChart({ adsData }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  // Aynı güne ait birden fazla kanal/kayıt varsa grafikte tek günlük tutar olarak göster.
  const sorted = useMemo(() => {
    const byDay = new Map()
    adsData.forEach(ad => {
      const day = calendarDayKey(ad.date)
      if (!day) return
      byDay.set(day, (byDay.get(day) || 0) + (Number(ad.spend) || 0))
    })
    return [...byDay.entries()].map(([day, spend]) => ({ day, spend })).sort((a, b) => a.day.localeCompare(b.day))
  }, [adsData])
  useEffect(() => {
    if (sorted.length === 0) return
    if (chartRef.current) chartRef.current.destroy()
    chartRef.current = new Chart(ref.current, {
      type: 'line',
      data: {
        labels: sorted.map(w => new Date(`${w.day}T12:00:00`).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })),
        datasets: [{ label: 'Harcama (TL)', data: sorted.map(w => w.spend), borderColor: '#378ADD', backgroundColor: 'rgba(55,138,221,0.15)', fill: true, tension: 0.3 }]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [sorted])
  if (sorted.length === 0) return null
  return <div style={{ position: 'relative', width: '100%', height: 220 }}><canvas ref={ref} /></div>
}

function SecurityNotice({ isAdmin }) {
  if (!isAdmin) return null
  return (
    <div style={{ background: '#FAFAFC', borderRadius: 12, padding: '1rem 1.25rem', marginTop: '1.5rem', fontSize: 12, color: T.textSoft }}>
      <p style={{ margin: '0 0 8px', fontWeight: 600, color: '#222' }}>🔒 Veri koruma durumu</p>
      <p style={{ margin: '2px 0' }}>✓ Toplu dışa aktarma (CSV/Excel indirme) kapalı — sadece görüntüleme</p>
      <p style={{ margin: '2px 0' }}>✓ Telefon numaraları personelden gizli, sadece admin/yönetici görür</p>
      <p style={{ margin: '2px 0' }}>✓ Her şube verisi izole — diğer şubeler birbirini göremez</p>
      <p style={{ margin: '2px 0' }}>✓ Erişim, ödeme durumuna göre anında askıya alınabilir</p>
    </div>
  )
}

const PERMISSION_LABELS = {
  can_see_phone: 'Telefon numarasını görebilir',
  can_see_revenue: 'Ciro / satış tutarını görebilir',
  can_see_all_branches: 'Tüm şubeleri görebilir',
  can_add_lead: 'Lead / görüşme kaydı ekleyebilir',
  can_edit_any_lead: 'Herkesin kaydını düzenleyebilir',
  can_delete_lead: 'Kayıt silebilir',
  can_manage_users: 'Kullanıcı ekleyip çıkarabilir',
  can_manage_branches: 'Şube ekleyip çıkarabilir',
  can_enter_ads_data: 'Haftalık reklam verisi girebilir',
  can_see_calendar: 'Randevu takvimini görebilir',
  can_export_data: 'Müşteri listesini dışa aktarabilir (CSV/Excel)'
}

const PERMISSION_GROUPS = [
  { label: 'Veri erişimi', description: 'Hassas müşteri ve finans verileri', keys: ['can_see_phone', 'can_see_revenue', 'can_see_all_branches'] },
  { label: 'Kayıt işlemleri', description: 'Danışan kayıtlarındaki yetkiler', keys: ['can_add_lead', 'can_edit_any_lead', 'can_delete_lead'] },
  { label: 'Operasyon', description: 'Takvim, reklam ve dışa aktarma', keys: ['can_see_calendar', 'can_enter_ads_data', 'can_export_data'] },
  { label: 'Yönetim', description: 'Kullanıcı ve şube yönetimi', keys: ['can_manage_users', 'can_manage_branches'] },
]

function PermissionSwitch({ checked, disabled, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      style={{
        width: 42, height: 24, borderRadius: 999, border: 'none', padding: 3, flexShrink: 0,
        background: checked ? T.primary : '#D9DEE8', cursor: disabled ? 'wait' : 'pointer',
        opacity: disabled ? 0.65 : 1, transition: 'background .18s ease'
      }}
    >
      <span style={{
        display: 'block', width: 18, height: 18, borderRadius: '50%', background: '#fff',
        transform: checked ? 'translateX(18px)' : 'translateX(0)', transition: 'transform .18s ease',
        boxShadow: '0 1px 3px rgba(20,32,57,.2)'
      }} />
    </button>
  )
}

function PermissionTemplateManager({ isMobile }) {
  const [templates, setTemplates] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [savingId, setSavingId] = useState(null)
  const [err, setErr] = useState('')
  const [editingNameFor, setEditingNameFor] = useState(null)
  const [nameValue, setNameValue] = useState('')
  const [newTplName, setNewTplName] = useState('')
  const [creating, setCreating] = useState(false)
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null)
  const [expandedTemplateId, setExpandedTemplateId] = useState(null)
  const [openActionsFor, setOpenActionsFor] = useState(null)

  useEffect(() => { load() }, [])

  async function load() {
    const { data } = await supabase.from('permission_templates').select('*').order('name')
    setTemplates(data || [])
    setExpandedTemplateId(data?.[0]?.id || null)
    setLoaded(true)
  }

  async function toggle(tpl, key) {
    setErr('')
    const newValue = !tpl[key]
    setSavingId(tpl.id)
    const { data, error, status } = await supabase.from('permission_templates').update({ [key]: newValue }).eq('id', tpl.id).select()
    if (error) {
      setErr(`Kaydedilemedi (hata): ${error.message} [kod: ${error.code || '-'}]`)
    } else if (data && data.length > 0) {
      setTemplates(prev => prev.map(t => t.id === tpl.id ? data[0] : t))
    } else {
      setErr(`Kaydedilemedi: 0 satır güncellendi (status: ${status}).`)
    }
    setSavingId(null)
  }

  async function submitNameChange(tpl) {
    const trimmed = nameValue.trim()
    if (!trimmed) return
    const { data } = await supabase.from('permission_templates').update({ name: trimmed }).eq('id', tpl.id).select()
    if (data && data.length > 0) setTemplates(prev => prev.map(t => t.id === tpl.id ? data[0] : t))
    setEditingNameFor(null); setNameValue('')
  }

  async function createTemplate(e) {
    e.preventDefault()
    setErr('')
    const trimmed = newTplName.trim()
    if (!trimmed) return
    setCreating(true)
    const newId = 'tpl_' + uid()
    // Yeni şablon, en kısıtlı (hiçbir özel yetki olmayan) haliyle başlar - admin sonra checkbox'larla açar
    const { data, error } = await supabase.from('permission_templates').insert({
      id: newId, name: trimmed,
      can_see_phone: false, can_see_revenue: false, can_see_all_branches: false,
      can_add_lead: true, can_edit_any_lead: false, can_delete_lead: false,
      can_manage_users: false, can_manage_branches: false, can_enter_ads_data: false,
      can_see_calendar: true
    }).select()
    if (error) {
      setErr(`Şablon oluşturulamadı: ${error.message}`)
    } else if (data && data.length > 0) {
      setTemplates(prev => [...prev, data[0]].sort((a, b) => a.name.localeCompare(b.name)))
      setNewTplName('')
    }
    setCreating(false)
  }

  async function deleteTemplate(tpl) {
    if (confirmingDeleteId !== tpl.id) { setConfirmingDeleteId(tpl.id); return }
    setErr('')
    const { error } = await supabase.from('permission_templates').delete().eq('id', tpl.id)
    if (error) {
      setErr(`Silinemedi: ${error.message}. Bu şablona bağlı kullanıcılar olabilir, önce onları başka bir şablona taşıyın.`)
    } else {
      setTemplates(prev => prev.filter(t => t.id !== tpl.id))
    }
    setConfirmingDeleteId(null)
  }

  if (!loaded) return null

  return (
    <section style={{ ...cardStyle, padding: isMobile ? 14 : 20, marginTop: isMobile ? '1rem' : '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14, alignItems: 'flex-start', marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <p style={{ fontWeight: 800, fontSize: 17, margin: '0 0 5px', color: T.text }}>İzin şablonları</p>
          <p style={{ fontSize: 12.5, lineHeight: 1.5, color: T.textSoft, margin: 0, maxWidth: 650 }}>Yetkileri şablon bazında yönetin. Değişiklikler, o şablona bağlı kullanıcılara anında uygulanır.</p>
        </div>
        <span style={{ padding: '6px 10px', borderRadius: 999, color: T.primary, background: T.primaryLight, fontSize: 11.5, fontWeight: 800 }}>Süper Admin</span>
      </div>
      {err && <p style={{ fontSize: 13, color: T.red, margin: '0 0 14px', fontWeight: 700 }}>{err}</p>}
      {templates.map(tpl => {
        const isExpanded = expandedTemplateId === tpl.id
        const activePermissions = Object.keys(PERMISSION_LABELS).filter(key => !!tpl[key]).length
        return (
          <div key={tpl.id} style={{ marginBottom: 12, border: `1px solid ${isExpanded ? '#CFC9F8' : T.border}`, borderRadius: 14, overflow: 'visible', background: isExpanded ? '#FCFBFF' : '#fff', transition: 'border-color .18s ease' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: isMobile ? '12px' : '14px 16px' }}>
              <button type="button" onClick={() => setExpandedTemplateId(isExpanded ? null : tpl.id)} aria-expanded={isExpanded} style={{ display: 'flex', alignItems: 'center', gap: 11, flex: 1, minWidth: 0, border: 'none', background: 'transparent', padding: 0, textAlign: 'left', cursor: 'pointer', color: T.text }}>
                <span style={{ width: 34, height: 34, borderRadius: 10, display: 'grid', placeItems: 'center', color: T.primary, background: T.primaryLight, fontWeight: 900, flexShrink: 0 }}>{(tpl.name || '?').trim().charAt(0).toLocaleUpperCase('tr')}</span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 800, fontSize: 14, color: T.text }}>{tpl.name}</span>
                  <span style={{ display: 'block', marginTop: 2, color: T.textFaint, fontSize: 11.5 }}>{activePermissions} / {Object.keys(PERMISSION_LABELS).length} yetki açık{savingId === tpl.id ? ' · kaydediliyor…' : ''}</span>
                </span>
              </button>
              <span style={{ padding: '5px 8px', borderRadius: 999, fontSize: 10.5, fontWeight: 800, color: isExpanded ? T.primary : T.textSoft, background: isExpanded ? T.primaryLight : T.cardSoft }}>{isExpanded ? 'Açık' : 'Kapalı'}</span>
              <div style={{ position: 'relative', flexShrink: 0 }}>
                <button type="button" aria-label={`${tpl.name} işlemleri`} onClick={() => setOpenActionsFor(openActionsFor === tpl.id ? null : tpl.id)} style={{ width: 32, height: 32, borderRadius: 8, border: `1px solid ${T.border}`, background: '#fff', color: T.textSoft, cursor: 'pointer', fontSize: 17, lineHeight: 1 }}>•••</button>
                {openActionsFor === tpl.id && (
                  <div style={{ position: 'absolute', zIndex: 5, right: 0, top: 38, minWidth: 160, padding: 5, border: `1px solid ${T.border}`, borderRadius: 10, background: '#fff', boxShadow: '0 12px 28px rgba(20,32,57,.14)' }}>
                    <button type="button" onClick={() => { setEditingNameFor(tpl.id); setNameValue(tpl.name); setExpandedTemplateId(tpl.id); setOpenActionsFor(null) }} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 9px', border: 'none', borderRadius: 7, background: 'transparent', color: T.text, fontSize: 12.5, cursor: 'pointer' }}>Adını değiştir</button>
                    {tpl.id !== 'tpl_super_admin' && <button type="button" onClick={() => deleteTemplate(tpl)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 9px', border: 'none', borderRadius: 7, background: confirmingDeleteId === tpl.id ? T.redBg : 'transparent', color: T.red, fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>{confirmingDeleteId === tpl.id ? 'Silmek için tekrar tıkla' : 'Şablonu sil'}</button>}
                  </div>
                )}
              </div>
              <ChevronDown size={18} color={T.textFaint} style={{ flexShrink: 0, transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform .18s ease' }} />
            </div>
            {isExpanded && (
              <div style={{ borderTop: `1px solid ${T.border}`, padding: isMobile ? 12 : 16 }}>
                {editingNameFor === tpl.id && (
                  <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
                    <input type="text" aria-label="Şablon adı" placeholder="Şablon adı" value={nameValue} onChange={e => setNameValue(e.target.value)} style={{ ...inputStyle, flex: '1 1 200px', padding: '9px 11px', fontSize: 13 }} />
                    <button type="button" onClick={() => submitNameChange(tpl)} style={{ padding: '9px 13px', borderRadius: 9, background: T.primary, color: '#fff', border: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 750 }}>Kaydet</button>
                    <button type="button" onClick={() => { setEditingNameFor(null); setNameValue('') }} style={{ padding: '9px 11px', borderRadius: 9, background: '#fff', color: T.textSoft, border: `1px solid ${T.border}`, cursor: 'pointer', fontSize: 12.5, fontWeight: 700 }}>Vazgeç</button>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                  {PERMISSION_GROUPS.map(group => (
                    <section key={group.label} style={{ border: `1px solid ${T.border}`, borderRadius: 11, overflow: 'hidden', background: '#fff' }}>
                      <div style={{ padding: '10px 12px', background: '#F8F8FA', borderBottom: `1px solid ${T.border}` }}>
                        <p style={{ fontSize: 12.5, fontWeight: 800, color: T.text, margin: 0 }}>{group.label}</p>
                        <p style={{ color: T.textFaint, fontSize: 10.5, margin: '2px 0 0' }}>{group.description}</p>
                      </div>
                      <div style={{ padding: '2px 12px' }}>
                        {group.keys.map(key => (
                          <div key={key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: key === group.keys[group.keys.length - 1] ? 'none' : `1px solid ${T.border}` }}>
                            <span style={{ color: T.text, fontSize: 12.5, fontWeight: 600, lineHeight: 1.35 }}>{PERMISSION_LABELS[key]}</span>
                            <PermissionSwitch checked={!!tpl[key]} disabled={savingId === tpl.id} onChange={() => toggle(tpl, key)} label={PERMISSION_LABELS[key]} />
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      })}

      <div style={{ marginTop: 16, padding: isMobile ? 12 : 14, borderRadius: 12, border: '1px dashed #C9C4F5', background: '#FAF9FF' }}>
        <p style={{ fontWeight: 800, fontSize: 13.5, color: T.text, margin: '0 0 3px' }}>Yeni şablon oluştur</p>
        <p style={{ color: T.textSoft, fontSize: 11.5, margin: '0 0 10px' }}>Varsayılan olarak yalnızca kayıt ekleme ve takvim görüntüleme açıktır.</p>
        <form onSubmit={createTemplate} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input type="text" placeholder="Örn. Muhasebe veya Şube Yöneticisi" value={newTplName} onChange={e => setNewTplName(e.target.value)} style={{ ...inputStyle, flex: '1 1 220px', padding: '9px 11px', fontSize: 13 }} />
          <button type="submit" disabled={creating} style={{ padding: '9px 14px', borderRadius: 9, background: T.primary, color: '#fff', border: 'none', cursor: creating ? 'wait' : 'pointer', fontWeight: 750, fontSize: 12.5 }}>
            {creating ? 'Oluşturuluyor…' : 'Şablon oluştur'}
          </button>
        </form>
      </div>
    </section>
  )
}

const NAV_ITEMS = [
  { key: 'overview', label: 'Genel Bakış', icon: <Home size={18} />, show: () => true },
  { key: 'opportunities', label: 'Takip Merkezi', icon: <Flame size={18} />, show: () => true },
  { key: 'clients', label: 'Danışanlar', icon: <Users size={18} />, show: () => true },
  { key: 'appointments', label: 'Randevular', icon: <CalendarDays size={18} />, show: perms => perms.can_see_calendar },
  { key: 'reports', label: 'Raporlar', icon: <BarChart3 size={18} />, show: perms => perms.can_see_revenue },
  { key: 'ads', label: 'Reklam Kaynakları', icon: <Megaphone size={18} />, show: perms => perms.can_enter_ads_data },
  { key: 'settings', label: 'Ayarlar', icon: <Settings size={18} />, show: () => true },
  { key: 'admin', label: 'Yönetim', icon: <ShieldCheck size={18} />, show: (perms, isSuperAdmin) => isSuperAdmin },
]

function SidebarNav({ items, activeTab, onSelect, currentUser, isSuperAdmin, canSeeOwnDataOnly, branchLabel, onLogout, onQuickAction, trialDaysLeft, onShowAnnouncements, hasUnreadAnnouncements }) {
  return (
    <div style={{
      width: 258, flexShrink: 0, background: T.sidebar, borderRight: 'none',
      minHeight: '100vh', padding: '24px 16px 18px', display: 'flex', flexDirection: 'column'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 6px 18px', marginBottom: 14 }}>
        <span style={{
          width: 37, height: 37, borderRadius: 11, background: '#fff',
          color: T.sidebar, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 17
        }}>M</span>
        <div>
          <p style={{ fontWeight: 800, fontSize: 13, margin: 0, color: T.sidebarText, lineHeight: 1.2, letterSpacing: '0.1em' }}>MÜŞTERİ<br />TAKİP</p>
        </div>
      </div>
      <div style={{
        background: 'rgba(255,255,255,0.075)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, padding: '9px 11px', marginBottom: trialDaysLeft != null ? 8 : 16,
        fontSize: 12, color: T.sidebarMuted, fontWeight: 600
      }}>{currentUser.full_name || currentUser.email} · {branchLabel}</div>
      {trialDaysLeft != null && (
        <div style={{
          borderRadius: 10, padding: '8px 11px', marginBottom: 16, fontSize: 11.5, fontWeight: 700,
          background: trialDaysLeft <= 2 ? '#FCEAEA' : '#FCF3E1', color: trialDaysLeft <= 2 ? '#E5615F' : '#E5A536',
        }}>
          {trialDaysLeft > 0 ? `⏰ Deneme süresi: ${trialDaysLeft} gün kaldı` : '⏰ Deneme süresi bugün doluyor'}
        </div>
      )}

      <button type="button" onClick={onShowAnnouncements} style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '9px 11px', marginBottom: 12,
        borderRadius: 10, border: hasUnreadAnnouncements ? '1px solid rgba(167,139,250,.55)' : '1px solid rgba(255,255,255,.08)',
        background: hasUnreadAnnouncements ? 'rgba(111,97,217,.22)' : 'rgba(255,255,255,.035)',
        color: hasUnreadAnnouncements ? '#fff' : T.sidebarMuted, cursor: 'pointer', textAlign: 'left', fontSize: 12.5, fontWeight: 700
      }}>
        <span style={{ position: 'relative', display: 'flex' }}>
          <Bell size={16} />
          {hasUnreadAnnouncements && <span style={{ position: 'absolute', width: 7, height: 7, borderRadius: '50%', background: '#F4B740', right: -2, top: -2, boxShadow: `0 0 0 2px ${T.sidebar}` }} />}
        </span>
        <span style={{ flex: 1 }}>Yenilikler</span>
        {hasUnreadAnnouncements && <span style={{ padding: '3px 6px', borderRadius: 999, background: '#F4B740', color: '#3B2A04', fontSize: 9.5, fontWeight: 900 }}>2 YENİ</span>}
      </button>

      <nav style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {items.map(item => {
          const active = activeTab === item.key
          return (
            <button key={item.key} onClick={() => onSelect(item.key)} style={{
              display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px', borderRadius: 10,
              border: active ? '1px solid rgba(255,255,255,0.1)' : '1px solid transparent', background: active ? 'rgba(255,255,255,0.12)' : 'transparent',
              color: active ? '#fff' : T.sidebarMuted,
              fontWeight: active ? 600 : 500, fontSize: 14, cursor: 'pointer',
              textAlign: 'left', width: '100%', transition: 'background 0.15s ease'
            }}>
              <span style={{ display: 'flex', opacity: active ? 1 : 0.8 }}>{item.icon}</span>
              {item.label}
            </button>
          )
        })}
      </nav>

      {onQuickAction && (
        <div style={{ marginTop: 22 }}>
          <p style={{ fontSize: 10.5, color: '#8190A8', textTransform: 'uppercase', letterSpacing: '0.1em', margin: '0 0 10px', fontWeight: 700 }}>Hızlı İşlemler</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <button onClick={() => onQuickAction('clients')} style={quickBtnStyle}><Plus size={14} /> Yeni Görüşme</button>
            <button onClick={() => onQuickAction('appointments')} style={quickBtnStyle}><Plus size={14} /> Randevu Oluştur</button>
            <button onClick={() => onQuickAction('ads')} style={quickBtnStyle}><Plus size={14} /> Reklam Verisi Gir</button>
          </div>
        </div>
      )}

      <div style={{ marginTop: 'auto', paddingTop: 18 }}>
        <button onClick={onLogout} style={{
          width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid rgba(237,242,250,0.12)',
          background: 'transparent', color: T.sidebarMuted, fontWeight: 500, fontSize: 13, cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8
        }}><LogOut size={14} /> Çıkış yap</button>
        <p style={{ fontSize: 10.5, color: '#8190A8', margin: '14px 0 0', textAlign: 'center' }}>Müşteri Takip v2.1.0</p>
      </div>
    </div>
  )
}

// Mobilde gösterilecek en fazla 4 ana sekme + "Diğer" — toplam 5 slotu aşmaz
const MOBILE_PRIMARY_KEYS = ['overview', 'clients', 'appointments', 'reports']

function BottomTabBar({ items, activeTab, onSelect, onMoreClick, isMoreActive }) {
  const primary = items.filter(i => MOBILE_PRIMARY_KEYS.includes(i.key))
  const overflow = items.filter(i => !MOBILE_PRIMARY_KEYS.includes(i.key))
  const showMore = overflow.length > 0

  const tabBtnStyle = (active) => ({
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    gap: 3, flex: 1, padding: '7px 2px 9px', border: 'none', background: 'transparent',
    color: active ? T.primary : T.textFaint, fontSize: 10.5, fontWeight: active ? 700 : 500,
    cursor: 'pointer', WebkitTapHighlightColor: 'transparent'
  })

  return (
    <nav style={{
      position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 50,
      display: 'flex', background: T.card, borderTop: `1px solid ${T.border}`,
      paddingBottom: 'env(safe-area-inset-bottom, 0px)'
    }}>
      {primary.map(item => {
        const active = activeTab === item.key && !isMoreActive
        return (
          <button key={item.key} onClick={() => onSelect(item.key)} style={tabBtnStyle(active)}>
            <span style={{ display: 'flex', opacity: active ? 1 : 0.85 }}>{item.icon}</span>
            {item.label}
          </button>
        )
      })}
      {showMore && (
        <button onClick={onMoreClick} style={tabBtnStyle(isMoreActive)}>
          <span style={{ display: 'flex', opacity: isMoreActive ? 1 : 0.85 }}><Settings size={18} /></span>
          Diğer
        </button>
      )}
    </nav>
  )
}

function MobileTopBar({ currentUser, branchLabel, onLogout, trialDaysLeft, onShowAnnouncements, hasUnreadAnnouncements }) {
  return (
    <div style={{
      position: 'sticky', top: 0, zIndex: 40, display: 'flex', flexDirection: 'column',
      padding: '10px 14px', background: T.card,
      borderBottom: `1px solid ${T.border}`, width: '100%', boxSizing: 'border-box'
    }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
        <span style={{
          width: 30, height: 30, borderRadius: 8, background: `linear-gradient(135deg, ${T.primary}, #A78BFA)`,
          color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 14, flexShrink: 0
        }}>M</span>
        <div style={{ minWidth: 0 }}>
          <p style={{ fontWeight: 700, fontSize: 13, margin: 0, color: T.text, lineHeight: 1.2 }}>Müşteri Takip</p>
          <p style={{ fontSize: 11, margin: 0, color: T.textSoft, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{currentUser.full_name || currentUser.email} · {branchLabel}</p>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
        <button type="button" onClick={onShowAnnouncements} aria-label="Yenilikleri aç" style={{
          position: 'relative', padding: '7px 9px', borderRadius: 9, border: `1px solid ${hasUnreadAnnouncements ? '#CFC9F8' : T.border}`,
          background: hasUnreadAnnouncements ? T.primaryLight : 'transparent', color: hasUnreadAnnouncements ? T.primary : T.textSoft,
          cursor: 'pointer', display: 'flex', alignItems: 'center'
        }}>
          <Bell size={15} />
          {hasUnreadAnnouncements && <span style={{ position: 'absolute', width: 7, height: 7, borderRadius: '50%', background: T.red, right: 5, top: 5, boxShadow: '0 0 0 2px #fff' }} />}
        </button>
        <button onClick={onLogout} style={{
          padding: '7px 9px', borderRadius: 9, border: `1px solid ${T.border}`,
          background: 'transparent', color: T.textSoft, cursor: 'pointer', display: 'flex', alignItems: 'center'
        }}><LogOut size={15} /></button>
      </div>
    </div>
    {trialDaysLeft != null && (
      <div style={{
        borderRadius: 8, padding: '5px 10px', marginTop: 8, fontSize: 11, fontWeight: 700, display: 'inline-block',
        background: trialDaysLeft <= 2 ? '#FCEAEA' : '#FCF3E1', color: trialDaysLeft <= 2 ? '#E5615F' : '#E5A536',
      }}>
        {trialDaysLeft > 0 ? `⏰ Deneme: ${trialDaysLeft} gün kaldı` : '⏰ Deneme bugün doluyor'}
      </div>
    )}
    </div>
  )
}

function MobileMoreSheet({ items, onSelect, onLogout }) {
  const overflow = items.filter(i => !MOBILE_PRIMARY_KEYS.includes(i.key))
  return (
    <div>
      <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: '0 0 18px' }}>Diğer</h1>
      <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, overflow: 'hidden' }}>
        {overflow.map((item, i) => (
          <button key={item.key} onClick={() => onSelect(item.key)} style={{
            display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '14px 16px',
            border: 'none', borderBottom: i < overflow.length - 1 ? `1px solid ${T.border}` : 'none',
            background: 'transparent', color: T.text, fontSize: 14.5, fontWeight: 500, cursor: 'pointer', textAlign: 'left'
          }}>
            <span style={{ display: 'flex', color: T.textSoft }}>{item.icon}</span>
            {item.label}
          </button>
        ))}
        <button onClick={onLogout} style={{
          display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '14px 16px',
          border: 'none', borderTop: `1px solid ${T.border}`,
          background: 'transparent', color: T.red, fontSize: 14.5, fontWeight: 500, cursor: 'pointer', textAlign: 'left'
        }}>
          <span style={{ display: 'flex' }}><LogOut size={18} /></span>
          Çıkış yap
        </button>
      </div>
      <p style={{ fontSize: 11, color: T.textFaint, margin: '16px 0 0', textAlign: 'center' }}>Müşteri Takip v2.1.0</p>
    </div>
  )
}

function FunnelSection({ stats, isMobile }) {
  const stages = [
    {
      label: '1. Meta mesajı',
      value: stats.metaMessages,
      icon: <MessageCircle size={20} />,
      color: T.primary,
      bg: 'linear-gradient(135deg, rgba(124,92,252,0.38), rgba(124,92,252,0.08))'
    },
    {
      label: '2. Meta kaynaklı randevu',
      value: stats.appointed,
      icon: <CalendarDays size={20} />,
      color: T.blue,
      bg: 'linear-gradient(135deg, rgba(59,130,246,0.36), rgba(59,130,246,0.08))'
    },
    {
      label: '3. Meta kaynaklı satış',
      value: stats.metaSales,
      icon: <ShoppingCart size={20} />,
      color: T.orange,
      bg: 'linear-gradient(135deg, rgba(245,158,11,0.35), rgba(245,158,11,0.08))'
    },
  ]

  const stageRates = [null, stats.pctAppointmentFromMeta, stats.pctMetaSalesFromMessages]

  return (
    <div style={{ ...cardStyle, padding: isMobile ? 14 : 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 10 : 0, marginBottom: 18 }}>
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 800, margin: 0, color: T.text }}>
            Bu ayın Meta satış hunisi
          </h2>
          <p style={{ fontSize: 12.5, color: T.textSoft, margin: '4px 0 0' }}>
            Mesaj günü, randevu günü ve satış günü bu ay içinde olan Meta sonuçları.
          </p>
        </div>

        <span style={{
          background: T.greenBg,
          color: T.green,
          border: '1px solid rgba(34,197,94,0.25)',
          padding: '7px 10px',
          borderRadius: 999,
          fontSize: 12,
          fontWeight: 700
        }}>
          {stats.rate == null ? 'Meta oranı hesaplanamıyor' : `Mesaja göre Meta satış oranı %${stats.rate}`}
        </span>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
        gap: isMobile ? 10 : 12,
        alignItems: 'stretch'
      }}>
        {stages.map((s, i) => (
          <div key={s.label} style={{ minWidth: 0, height: '100%' }}>
            <div style={{
              height: '100%',
              minHeight: isMobile ? 188 : 220,
              borderRadius: 15,
              padding: isMobile ? 13 : 16,
              background: s.bg,
              border: `1px solid ${T.border}`,
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              overflow: 'hidden'
            }}>
              <div>
                <p style={{
                  fontSize: 12,
                  color: T.textSoft,
                  margin: 0,
                  fontWeight: 700,
                  lineHeight: 1.35,
                  minHeight: 34
                }}>
                  {s.label}
                </p>

                <p style={{
                  fontSize: isMobile ? 26 : 34,
                  fontWeight: 900,
                  margin: '10px 0 0',
                  color: T.text,
                  letterSpacing: '-0.03em'
                }}>
                  {s.value ?? '—'}
                </p>
                <div style={{ minHeight: 27, marginTop: 8 }}>
                  {stageRates[i] != null && (
                    <span style={{ display: 'inline-flex', padding: '4px 7px', borderRadius: 999, fontSize: 10.5, fontWeight: 750, color: s.color, background: 'rgba(255,255,255,.72)', whiteSpace: 'nowrap' }}>
                      Mesaja oran %{stageRates[i]}
                    </span>
                  )}
                </div>
              </div>

              <div style={{
                width: isMobile ? 32 : 38,
                height: isMobile ? 32 : 38,
                borderRadius: 12,
                background: 'rgba(255,255,255,0.06)',
                color: s.color,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                {s.icon}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function LossAnalysis({ stats }) {
  const items = [
    { text: 'Randevu verildi, gelmedi', basis: 'Bu ayki randevuların', count: stats.noShowCount, rate: stats.pctNoShow },
    { text: 'Geldi, satın almadı', basis: 'Bu ay gelenlerin', count: stats.notBoughtCount, rate: stats.pctNotBought },
    { text: 'Cevap alınamadı', basis: 'Bu ay açılan kayıtların', count: stats.noResponseCount, rate: stats.pctNoResponse },
  ]
  return (
    <div style={{ ...cardStyle, padding: '1.25rem' }}>
      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 4px', color: T.text }}>Bu ayın kayıp analizi</h2>
      <p style={{ fontSize: 11.5, lineHeight: 1.45, color: T.textSoft, margin: '0 0 10px' }}>Gelmeme ve satın almama randevu tarihine; cevapsız kayıtlar açılış tarihine göre.</p>
      {items.map((it, i) => (
        <div key={it.text} style={{
          display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', gap: 12, alignItems: 'center', padding: '13px 0',
          borderBottom: i < items.length - 1 ? `1px solid ${T.border}` : 'none', fontSize: 13.5
        }}>
          <span style={{ color: T.text }}><span style={{ display: 'block' }}>{it.text}</span><small style={{ color: T.textFaint }}>{it.basis}</small></span>
          <span style={{ color: T.textSoft }}>{it.count} kişi</span>
          <span style={{ color: T.red, fontWeight: 700 }}>%{it.rate}</span>
        </div>
      ))}
    </div>
  )
}

function ChannelDonut({ leads }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  const data = useMemo(() => {
    const counts = {}
    CHANNELS.forEach(c => counts[c] = 0)
    leads.forEach(l => { if (counts[l.channel] !== undefined) counts[l.channel]++ })
    const total = leads.length || 1
    return CHANNELS
      .map(c => ({ label: c, count: counts[c], pct: Math.round((counts[c] / total) * 100) }))
      .filter(item => item.count > 0)
  }, [leads])
  useEffect(() => {
    if (chartRef.current) chartRef.current.destroy()
    if (data.length === 0) return
    chartRef.current = new Chart(ref.current, {
      type: 'doughnut',
      data: { labels: data.map(d => d.label), datasets: [{ data: data.map(d => d.count), backgroundColor: data.map(d => CHANNEL_HEX[d.label]), borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, cutout: '68%' }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [data])
  if (data.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>Bu ay için kaynak verisi yok.</p>
  return (
    <div>
      <div style={{ position: 'relative', width: 140, height: 140, margin: '0 auto' }}><canvas ref={ref} /></div>
      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data.map(d => (
          <div key={d.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: T.textSoft }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: CHANNEL_HEX[d.label], flexShrink: 0 }} />
            {d.label} <span style={{ color: T.text, fontWeight: 600 }}>%{d.pct} ({d.count})</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function MonthlyTrendChart({ leads }) {
  const ref = useRef(null)
  const chartRef = useRef(null)
  const data = useMemo(() => {
    const byDay = new Map()
    leads.forEach(l => {
      const day = calendarDayKey(l.date)
      if (day) byDay.set(day, (byDay.get(day) || 0) + 1)
    })
    const sortedDays = [...byDay.keys()].sort()
    return {
      labels: sortedDays.map(day => new Date(`${day}T12:00:00`).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })),
      values: sortedDays.map(day => byDay.get(day))
    }
  }, [leads])
  useEffect(() => {
    if (chartRef.current) chartRef.current.destroy()
    if (data.labels.length === 0) return
    chartRef.current = new Chart(ref.current, {
      type: 'line',
      data: { labels: data.labels, datasets: [{ data: data.values, borderColor: T.primary, backgroundColor: 'rgba(124,92,252,0.15)', fill: true, tension: 0.35, pointRadius: 0 }] },
      options: {
        responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: T.textFaint, maxTicksLimit: 6 }, grid: { display: false } },
          y: { ticks: { color: T.textFaint, precision: 0 }, grid: { color: T.border } }
        }
      }
    })
    return () => { if (chartRef.current) chartRef.current.destroy() }
  }, [data])
  if (data.labels.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>Henüz veri yok.</p>
  return <div style={{ position: 'relative', width: '100%', height: 176 }}><canvas ref={ref} /></div>
}

function AdsPerformanceTable({ adsData, leads, isMobile, metaReady = false, canSeeRevenue = false, messageBreakdown = null }) {
  const rows = useMemo(() => {
    // Kartın başlığındaki “Bu Ay” ifadesi gerçek bir takvim ayını anlatır.
    // Geçmiş reklam ve danışan kayıtlarını silmeden, yalnızca bu hesaptan hariç tutuyoruz.
    const now = new Date(`${turkeyDateString()}T12:00:00`)
    const monthStart = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)))
    const nextMonthStart = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth() + 1, 1)))
    const isThisMonth = (value) => {
      const date = new Date(value)
      return !Number.isNaN(date.getTime()) && date >= monthStart && date < nextMonthStart
    }
    const thisMonthAds = adsData.filter(ad => isThisMonth(ad.date))
    const thisMonthSales = salesInPeriod(leads, monthStart, nextMonthStart)
    const byChannel = {}
    thisMonthAds.forEach(w => {
      const ch = w.channel || 'Instagram'
      if (!byChannel[ch]) byChannel[ch] = { spend: 0, messages: 0 }
      byChannel[ch].spend += Number(w.spend) || 0
      byChannel[ch].messages += Number(w.messages) || 0
    })
    return Object.keys(byChannel).map(ch => {
      // Meta otomatik verisindeki kanal adı ile formda seçilen kaynak adı farklıdır.
      // İşletmenin kullanımına göre Meta'dan gelen mesajlar Instagram DM ve WhatsApp
      // olarak kaydedildiği için, ücretli Meta performansına sadece bu iki kaynak girer.
      // Organik, telefon vb. kaynaklar bilerek hariç tutulur; ROAS şişmez.
      const attributedChannels = ch === 'Meta (Otomatik)' ? ['Instagram', 'WhatsApp'] : [ch]
      const attributedSales = thisMonthSales.filter(lead => attributedChannels.includes(lead.channel))
      const sales = attributedSales.length
      const spend = byChannel[ch].spend
      const revenue = attributedSales.reduce((sum, lead) => sum + (Number(lead.sale_amount) || 0), 0)
      const roas = canSeeRevenue && (ch !== 'Meta (Otomatik)' || metaReady) && spend > 0 ? (revenue / spend).toFixed(1) : '—'
      return {
        channel: ch,
        label: ch === 'Meta (Otomatik)' ? 'Meta reklamları' : ch,
        detail: ch === 'Meta (Otomatik)' ? 'Instagram DM ve WhatsApp kaynaklı satışlar' : 'Bu kaynağa ait sonuçlar',
        spend, messages: byChannel[ch].messages, sales, revenue, roas
      }
    }).sort((a, b) => b.spend - a.spend)
  }, [adsData, leads, metaReady, canSeeRevenue])

  if (rows.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>{metaReady ? 'Bu ay için reklam sonucu yok.' : 'Bu ayın Meta verisi henüz doğrulanmadı. Reklam Kaynakları’ndan seçili dönemi çekin.'}</p>

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {rows.map(r => (
        <div key={r.channel} style={{ border: `1px solid ${T.border}`, background: '#FCFCFD', borderRadius: 12, padding: isMobile ? 12 : 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', marginBottom: 12 }}>
            <div>
              <p style={{ color: T.text, fontWeight: 800, fontSize: 14, margin: 0 }}>{r.label}</p>
              <p style={{ color: T.textSoft, fontSize: 11.5, margin: '3px 0 0' }}>{r.detail}</p>
            </div>
            <span style={{ color: r.roas !== '—' && Number(r.roas) >= 2 ? T.green : T.orange, fontWeight: 800, fontSize: 14, whiteSpace: 'nowrap' }}>{r.roas}{r.roas !== '—' ? 'x ROAS' : ''}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            <div><div style={{ color: T.textFaint, fontSize: 10.5, fontWeight: 700 }}>HARCAMA</div><div style={{ color: T.text, fontWeight: 800, fontSize: isMobile ? 14 : 15, marginTop: 3 }}>{r.channel === 'Meta (Otomatik)' && !metaReady ? '—' : fmtTL(Math.round(r.spend))}</div></div>
            <div><div style={{ color: T.textFaint, fontSize: 10.5, fontWeight: 700 }}>MESAJ</div><div style={{ color: T.text, fontWeight: 800, fontSize: isMobile ? 16 : 18, marginTop: 3 }}>{r.channel === 'Meta (Otomatik)' && !metaReady ? '—' : r.messages}</div></div>
            <div><div style={{ color: T.textFaint, fontSize: 10.5, fontWeight: 700 }}>META SATIŞ</div><div style={{ color: r.sales > 0 ? T.green : T.text, fontWeight: 800, fontSize: isMobile ? 16 : 18, marginTop: 3 }}>{r.sales}</div></div>
          </div>
          {r.channel === 'Meta (Otomatik)' && messageBreakdown && (
            <div style={{ borderTop: `1px solid ${T.border}`, marginTop: 12, paddingTop: 12 }}>
              <MetaMessageBreakdownRows breakdown={messageBreakdown} ready={metaReady} />
              {metaReady && messageBreakdown.unclassified > 0 && <p style={{ color: '#8B651C', fontSize: 10.5, margin: '8px 0 0' }}>{messageBreakdown.unclassified} mesaj eski çekim olduğu için henüz kampanya türüne ayrılmadı.</p>}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function BranchesOverview({ branches, leads }) {
  const rows = useMemo(() => branches.filter(b => b.active !== false).map(b => {
    const branchLeads = leads.filter(l => l.branch_id === b.id)
    const arrived = branchLeads.filter(l => ['Satın almadı', 'Müşteri oldu'].includes(l.result)).length
    const revenue = branchLeads.filter(l => l.result === 'Müşteri oldu').reduce((s, l) => s + (Number(l.sale_amount) || 0), 0)
    return { name: b.name, arrived, revenue }
  }).sort((a, b) => b.revenue - a.revenue), [branches, leads])

  if (rows.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>Henüz şube yok.</p>

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: 11.5, color: T.textFaint, paddingBottom: 8, borderBottom: `1px solid ${T.border}`, gap: 24 }}>
        <span style={{ width: 70, textAlign: 'right' }}>GELEN</span>
        <span style={{ width: 80, textAlign: 'right' }}>CİRO</span>
      </div>
      {rows.map(r => (
        <div key={r.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: `1px solid ${T.border}`, fontSize: 13.5 }}>
          <span style={{ color: T.text }}>{r.name}</span>
          <div style={{ display: 'flex', gap: 24 }}>
            <span style={{ color: T.textSoft, width: 70, textAlign: 'right' }}>{r.arrived}</span>
            <span style={{ color: T.textSoft, width: 80, textAlign: 'right' }}>{fmtTL(r.revenue)}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

function RecentLeadsTable({ leads, canSeePhone, showBranch, branchNameFn, isMobile }) {
  const recent = useMemo(() => [...leads].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 6), [leads])
  if (recent.length === 0) return <p style={{ fontSize: 13, color: T.textSoft }}>Henüz kayıt yok.</p>

  if (isMobile) {
    return (
      <div>
        {recent.map(l => (
          <div key={l.id} style={{ padding: '11px 0', borderBottom: `1px solid ${T.border}`, minWidth: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ color: T.text, fontWeight: 600, fontSize: 13.5, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.name}</span>
              <span style={{ color: T.textFaint, fontSize: 11.5, flexShrink: 0 }}>{new Date(l.date).toLocaleDateString('tr-TR')}</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              <span style={{ background: T.primaryLight, color: T.primary, padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600 }}>{l.result}</span>
              <span style={{ color: T.textSoft, fontSize: 11.5 }}>{l.channel}{showBranch && ` · ${branchNameFn(l.branch_id)}`}</span>
            </div>
            {l.note && <p style={{ color: T.textSoft, fontSize: 12, margin: '6px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{l.note}</p>}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: showBranch ? '1.1fr 0.8fr 1fr 1.4fr 0.8fr 0.9fr' : '1.1fr 0.8fr 1fr 1.6fr 0.8fr', gap: 8, fontSize: 11.5, color: T.textFaint, paddingBottom: 8, borderBottom: `1px solid ${T.border}`, minWidth: 600 }}>
        <span>AD SOYAD</span><span>KAYNAK</span><span>DURUM</span><span>SON NOT</span><span>TARİH</span>{showBranch && <span>ŞUBE</span>}
      </div>
      {recent.map(l => (
        <div key={l.id} style={{ display: 'grid', gridTemplateColumns: showBranch ? '1.1fr 0.8fr 1fr 1.4fr 0.8fr 0.9fr' : '1.1fr 0.8fr 1fr 1.6fr 0.8fr', gap: 8, padding: '12px 0', borderBottom: `1px solid ${T.border}`, fontSize: 13, alignItems: 'center', minWidth: 600 }}>
          <span style={{ color: T.text, fontWeight: 600 }}>{l.name}</span>
          <span style={{ color: T.textSoft }}>{l.channel}</span>
          <span><span style={{ background: T.primaryLight, color: T.primary, padding: '3px 9px', borderRadius: 6, fontSize: 12, fontWeight: 600 }}>{l.result}</span></span>
          <span style={{ color: T.textSoft, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.note}</span>
          <span style={{ color: T.textFaint, fontSize: 12 }}>{new Date(l.date).toLocaleDateString('tr-TR')}</span>
          {showBranch && <span style={{ color: T.textFaint, fontSize: 12 }}>{branchNameFn(l.branch_id)}</span>}
        </div>
      ))}
    </div>
  )
}

export function PanelApp() {
  const [currentUser, setCurrentUser] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [branches, setBranches] = useState([])
  const [users, setUsers] = useState([])
  const [rawLeads, setLeads] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [followUpEvents, setFollowUpEvents] = useState([])
  const [followUpError, setFollowUpError] = useState('')
  const leads = useMemo(() => {
    const byLead = new Map(followUps.map(item => [item.lead_id, item]))
    return rawLeads.map(lead => ({ ...lead, followup: byLead.get(lead.id), followupUnavailable: Boolean(followUpError) }))
  }, [rawLeads, followUps, followUpError])
  const [reminderRules, setReminderRules] = useState([])
  const [leadNotes, setLeadNotes] = useState([])
  const [adsData, setAdsData] = useState([])
  const [metaHealth, setMetaHealth] = useState(EMPTY_META_HEALTH)
  const [adsError, setAdsError] = useState('')
  const [templates, setTemplates] = useState([])
  const [branchServices, setBranchServices] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [editingLead, setEditingLead] = useState(null)
  const [newProcessFrom, setNewProcessFrom] = useState(null)
  const [isLeadFormOpen, setIsLeadFormOpen] = useState(false)
  const [clientSearch, setClientSearch] = useState('')
  const [clientStatusFilter, setClientStatusFilter] = useState('all')
  const [clientSort, setClientSort] = useState('priority')
  const [adsSelectedBranch, setAdsSelectedBranch] = useState('')
  const [filterBranch, setFilterBranchState] = useState(() => {
    try { return localStorage.getItem('mt_filterBranch') || 'all' } catch { return 'all' }
  })
  const setFilterBranch = (val) => {
    setFilterBranchState(val)
    try { localStorage.setItem('mt_filterBranch', val) } catch {}
  }
  const [activeTab, setActiveTab] = useState('overview')
  const isMobile = useIsMobile()
  const [showMobileMore, setShowMobileMore] = useState(false)
  const [showProductUpdates, setShowProductUpdates] = useState(false)
  const [hasUnreadAnnouncements, setHasUnreadAnnouncements] = useState(false)

  function prepareProductUpdatesForUser(user) {
    let hasSeen = false
    try {
      hasSeen = localStorage.getItem(`mt_announcement_${user.id}_${LATEST_ANNOUNCEMENT_ID}`) === 'seen'
    } catch {
      hasSeen = false
    }
    setHasUnreadAnnouncements(!hasSeen)
    setShowProductUpdates(!hasSeen)
  }

  function acknowledgeProductUpdates() {
    if (currentUser?.id) {
      try { localStorage.setItem(`mt_announcement_${currentUser.id}_${LATEST_ANNOUNCEMENT_ID}`, 'seen') } catch {}
    }
    setHasUnreadAnnouncements(false)
    setShowProductUpdates(false)
  }

  // Her lead için, MEVCUT sonuç kategorisinde kaç not eklendiğini sayar.
  // Sonuç değiştiğinde (örn. Satın almadı -> Randevu aldı), eski kategorideki notlar sayılmaz,
  // sayaç o yeni kategoride sıfırdan başlar - bu yüzden lead_notes.result_at_time ile eşleştiriyoruz.
  // NOT: Bu hook, aşağıdaki early-return'lerden (if !currentUser, if !loaded) ÖNCE tanımlı olmak
  // ZORUNDA - aksi halde render'lar arası hook sayısı değişir ve React #310 hatası fırlatır.
  const noteCountByLeadId = useMemo(() => {
    const map = {}
    const leadById = {}
    leads.forEach(l => { leadById[l.id] = l })

    leadNotes.forEach(n => {
      const lead = leadById[n.lead_id]
      if (!lead) return
      // Yalnızca kayıtla aynı anda oluşturulan ilk açıklama “kayıt açma notu”dur.
      // İlk kayıt notsuz açılmışsa daha sonra eklenen ilk not gerçek görüşmedir ve
      // takip sayacına dahil edilmelidir.
      const noteTime = new Date(n.created_at).getTime()
      const openedTime = new Date(lead.date).getTime()
      if (Number.isFinite(noteTime) && Number.isFinite(openedTime) && noteTime === openedTime) return
      // result_at_time eski kayıtlarda olmayabilir (migration öncesi); o durumda güvenli tarafta kalıp say.
      if (n.result_at_time && n.result_at_time !== lead.result) return
      map[n.lead_id] = (map[n.lead_id] || 0) + 1
    })
    return map
  }, [leadNotes, leads])

  // branch_id + result -> rule objesi, hızlı erişim için.
  const reminderRuleMap = useMemo(() => {
    const m = {}
    reminderRules.forEach(r => { m[`${r.branch_id}__${r.result}`] = r })
    return m
  }, [reminderRules])
  function getReminderRule(lead) { return reminderRuleMap[`${lead.branch_id}__${lead.result}`] || null }

  async function saveReminderRule(rule) {
    const { data } = await supabase.from('reminder_rules').update({
      day_1: rule.day_1, day_2: rule.day_2, day_3: rule.day_3, cold_after: rule.cold_after,
      updated_at: new Date().toISOString(),
    }).eq('id', rule.id).select()
    if (data) setReminderRules(prev => prev.map(r => r.id === rule.id ? data[0] : r))
  }

  function loginAndPersist(user) {
    setCurrentUser(user)
    prepareProductUpdatesForUser(user)
  }

  async function logoutAndClear() {
    await supabase.auth.signOut()
    setCurrentUser(null)
    setShowProductUpdates(false)
    setHasUnreadAnnouncements(false)
    setLoaded(false)
  }

  // Supabase Auth session listener - sayfa yenilenince oturumu geri yükler
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user) {
        const { data: profile } = await supabase
          .from('app_users')
          .select('*, permission_templates(*)')
          .eq('id', session.user.id)
          .maybeSingle()
        if (profile && profile.active !== false) {
          loginAndPersist({ ...profile, permissions: profile.permission_templates })
        }
      }
      setAuthLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT') {
        setCurrentUser(null)
        setShowProductUpdates(false)
        setHasUnreadAnnouncements(false)
        setLoaded(false)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!currentUser) return
    loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser])

  async function loadAll() {
    setLoaded(false)
    const [b, u, l, a, t, bs, ln, rr, fu, fe, mh] = await Promise.all([
      supabase.from('branches').select('*').order('name'),
      supabase.from('app_users').select('*'),
      fetchFollowUpRows(supabase, 'leads'),
      fetchMetaRows(supabase, 'ads_data'),
      supabase.from('permission_templates').select('*'),
      supabase.from('branch_services').select('*').order('name'),
      supabase.from('lead_notes').select('*').order('created_at', { ascending: false }),
      supabase.from('reminder_rules').select('*'),
      fetchFollowUpRows(supabase, 'lead_followups'),
      fetchFollowUpRows(supabase, 'lead_followup_events'),
      fetchMetaHealth(supabase)
    ])
    setBranches(b.data || [])
    setUsers(u.data || [])
    setLeads((l.data || []).sort((a, b) => new Date(b.date) - new Date(a.date)))
    setAdsData(a.data || [])
    setAdsError(a.error ? 'Reklam kayıtları tam okunamadı. Bağlantıyı kontrol edip paneli yenileyin.' : '')
    setMetaHealth(mh)
    setTemplates(t.data || [])
    setBranchServices(bs.data || [])
    setLeadNotes(ln.data || [])
    setReminderRules(rr.data || [])
    setFollowUps(fu.data || [])
    setFollowUpEvents((fe.data || []).sort((a, b) => new Date(b.created_at) - new Date(a.created_at) || Number(b.id) - Number(a.id)))
    setFollowUpError(l.error || fu.error || fe.error ? (l.error ? 'Danışan kayıtları okunamadı. Bağlantıyı kontrol edip paneli yenileyin.' : followUpWriteError(fu.error || fe.error)) : '')
    if (b.data && b.data.length > 0) setAdsSelectedBranch(b.data[0].id)
    setLoaded(true)

    // Hesap sonradan askıya alınmışsa otomatik çıkış yap
    if (currentUser) {
      const stillActive = (u.data || []).find(usr => usr.id === currentUser.id)
      if (stillActive && stillActive.active === false) {
        logoutAndClear()
      }
    }
  }

  async function refreshMetaData() {
    const [ads, health] = await Promise.all([fetchMetaRows(supabase, 'ads_data'), fetchMetaHealth(supabase)])
    if (!ads.error) setAdsData(ads.data)
    setAdsError(ads.error ? 'Çekim sonrası reklam kayıtları okunamadı. Paneli yenileyin; eski ekran verisini güncel kabul etmeyin.' : '')
    setMetaHealth(health)
  }

  async function addLead(lead) {
    const amountError = saleAmountError(lead.result, lead.sale_amount)
    if (amountError) throw new Error(amountError)
    const { data, error } = await supabase.from('leads').insert({ ...lead, last_note_at: lead.date }).select()
    if (error || !data?.[0]) throw new Error(appointmentAwareWriteError(error))
    if (data?.[0]) {
      setLeads(prev => [data[0], ...prev])
      if (lead.note && lead.note.trim()) {
        const { data: noteData } = await supabase.from('lead_notes').insert({
          id: uid(), lead_id: lead.id, note: lead.note, created_by: lead.entered_by, created_at: lead.date, result_at_time: lead.result
        }).select()
        if (noteData) setLeadNotes(prev => [noteData[0], ...prev])
      }
    }
  }
  // updated içindeki 'note' alanı her zaman YENİ bir not olarak eklenir (üzerine yazmaz).
  // Diğer alanlar (result, channel, vb.) normal şekilde güncellenir.
  async function updateLead(updated, currentUsername) {
    const amountError = saleAmountError(updated.result, updated.sale_amount)
    if (amountError) throw new Error(amountError)
    const { note: newNoteText, ...leadFields } = updated
    const nowIso = new Date().toISOString()
    const hasNewNote = newNoteText && newNoteText.trim()

    const leadPayload = { ...leadFields }
    if (hasNewNote) {
      leadPayload.note = newNoteText
      leadPayload.last_note_at = nowIso
    }

    const { data, error } = await supabase.from('leads').update(leadPayload).eq('id', updated.id).select()
    if (error || !data?.[0]) throw new Error(appointmentAwareWriteError(error))
    setLeads(prev => prev.map(l => l.id === updated.id ? data[0] : l))

    if (hasNewNote) {
      const { data: noteData } = await supabase.from('lead_notes').insert({
        id: uid(), lead_id: updated.id, note: newNoteText, created_by: currentUsername, created_at: nowIso, result_at_time: updated.result
      }).select()
      if (noteData) setLeadNotes(prev => [noteData[0], ...prev])
    }
    setEditingLead(null)
  }
  async function deleteLead(id) {
    await supabase.from('leads').delete().eq('id', id)
    setLeads(prev => prev.filter(l => l.id !== id))
    setLeadNotes(prev => prev.filter(n => n.lead_id !== id))
    setEditingLead(null)
  }
  async function saveFollowUp(payload) {
    const lead = leads.find(item => item.id === payload.p_lead_id)
    if (!lead || !canManageFollowUp(lead, currentUser, perms.can_edit_any_lead, users)) throw new Error('Bu takip için düzenleme yetkiniz yok. Şube yöneticisinin size ataması gerekebilir.')
    const conversion = ['appointment', 'sale'].includes(payload.p_action)
    if (conversion && !canEditLead(lead)) throw new Error('Bu danışanın randevu/satış kaydını düzenleme yetkiniz yok.')
    const { data, error } = await supabase.rpc(conversion ? 'complete_lead_followup' : 'manage_lead_followup', payload)
    if (error || !data?.followup || !data?.event || !data?.lead) throw new Error(appointmentAwareWriteError(error, conversion ? followUpConversionWriteError : followUpWriteError))
    setFollowUps(previous => [data.followup, ...previous.filter(item => item.lead_id !== data.followup.lead_id)])
    const newEvents = data.events || [data.event]
    setFollowUpEvents(previous => [...newEvents, ...previous.filter(item => !newEvents.some(event => String(event.id) === String(item.id)))])
    setLeads(previous => previous.map(item => item.id === data.lead.id ? data.lead : item))
    if (data.note) setLeadNotes(previous => [data.note, ...previous])
  }
  async function addAdsWeek(week) {
    const { data } = await supabase.from('ads_data').insert(week).select()
    if (data) setAdsData(prev => [data[0], ...prev])
  }
  async function toggleActive(userId, currentActive) {
    const newActive = currentActive === false ? true : false
    const res = await authenticatedNetlifyFetch('/.netlify/functions/manage-user', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_active', userId, active: newActive }),
    })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'Kullanıcı güncellenemedi')
    if (result.user) setUsers(prev => prev.map(u => u.id === userId ? result.user : u))
  }
  // Ödeme bildirimi onaylandığında (WhatsApp/e-posta üzerinden manuel kontrol sonrası),
  // süper admin bu fonksiyonla kullanıcının erişimini seçilen süre kadar uzatır.
  // Mevcut bitiş tarihi hâlâ ileride bir tarihse (erken ödeme yapıldıysa) o tarihten,
  // geçmişte kaldıysa bugünden itibaren 30 gün eklenir.
  async function extendTrial(userId, days) {
    const res = await authenticatedNetlifyFetch('/.netlify/functions/manage-user', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'extend_trial', userId, days }),
    })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'Deneme süresi uzatılamadı')
    if (result.user) setUsers(prev => prev.map(u => u.id === userId ? result.user : u))
  }
  // Kalıcı olarak sınırsız erişim tanımak istersen (örn. özel anlaşma), is_trial'ı kapatır.
  async function grantUnlimitedAccess(userId) {
    const res = await authenticatedNetlifyFetch('/.netlify/functions/manage-user', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'grant_unlimited', userId }),
    })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'Sınırsız erişim verilemedi')
    if (result.user) setUsers(prev => prev.map(u => u.id === userId ? result.user : u))
  }
  async function addUser(user) {
    // Kullanıcı oluşturma admin API gerektirdiği için (service role key), bu işlem
    // güvenli sunucu tarafında (Netlify Function) yapılıyor, tarayıcıda değil.
    const res = await authenticatedNetlifyFetch('/.netlify/functions/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        password: user.password,
        full_name: user.full_name,
        branch_id: user.branch_id,
        role: user.role || 'staff',
        permission_template_id: user.permission_template_id,
        trial_days: user.trial_days,
      }),
    })
    const result = await res.json()
    if (!res.ok) {
      throw new Error(result.error || 'Kullanıcı oluşturulamadı')
    }
    if (result.user) setUsers(prev => [...prev, result.user])
    return result
  }
  async function deleteUser(userId) {
    // Hem app_users kaydını hem gerçek Supabase Auth girişini (service role
    // gerektirdiği için Netlify Function üzerinden) tamamen siler.
    const res = await authenticatedNetlifyFetch('/.netlify/functions/delete-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    })
    if (!res.ok) {
      const result = await res.json().catch(() => ({}))
      throw new Error(result.error || 'Kullanıcı silinemedi')
    }
    setUsers(prev => prev.filter(u => u.id !== userId))
  }
  async function changeUserPassword(userId, newPassword) {
    // Supabase Auth üzerinden şifre değiştirme (admin API gerektirir)
    // Şimdilik kullanıcıya şifre sıfırlama maili gönder
    const user = users.find(u => u.id === userId)
    if (user?.email) {
      await supabase.auth.resetPasswordForEmail(user.email, {
        redirectTo: 'https://musteritakip.net/giris',
      })
    }
  }
  async function changeUserEmail(userId, newEmail) {
    const res = await authenticatedNetlifyFetch('/.netlify/functions/manage-user', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'change_email', userId, email: newEmail }),
    })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'E-posta güncellenemedi')
    if (result.user) setUsers(prev => prev.map(u => u.id === userId ? result.user : u))
  }
  async function changeUserName(userId, newName) {
    const res = await authenticatedNetlifyFetch('/.netlify/functions/manage-user', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'change_name', userId, fullName: newName }),
    })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'Ad soyad güncellenemedi')
    if (result.user) setUsers(prev => prev.map(u => u.id === userId ? result.user : u))
  }
  async function addBranch(branch) {
    const { data } = await supabase.from('branches').insert(branch).select()
    if (data) setBranches(prev => [...prev, data[0]])
  }
  async function toggleBranchActive(id, currentActive) {
    const newActive = currentActive === false ? true : false
    const { data } = await supabase.from('branches').update({ active: newActive }).eq('id', id).select()
    if (data) setBranches(prev => prev.map(b => b.id === id ? data[0] : b))
  }
  async function saveWorkingHours(id, workingHours) {
    const { data } = await supabase.from('branches').update({ working_hours: workingHours }).eq('id', id).select()
    if (data) setBranches(prev => prev.map(b => b.id === id ? data[0] : b))
  }
  // Şubeyi kalıcı olarak siler, ama önce tüm verisini (leads, app_users) arşive kopyalar.
  // Arşivlenen veri geri panelde görünmez ama ileride toplu indirme için Supabase'de saklı kalır.
  async function deleteBranch(id) {
    const branch = branches.find(b => b.id === id)
    if (!branch) return
    if (followUpError) throw new Error('Takip geçmişi okunamadığı için şube arşivlenemez. Önce bağlantı/kurulum sorununu giderin.')

    const archiveId = uid()
    const branchLeads = leads.filter(l => l.branch_id === id)
    const branchUsers = users.filter(u => u.branch_id === id)

    // 1) Arşiv kaydı oluştur
    await supabase.from('archived_branches').insert({
      id: archiveId, original_branch_id: id, branch_name: branch.name,
    })

    // 2) Leads'i arşive kopyala
    if (branchLeads.length > 0) {
      const { error: archiveError } = await supabase.from('archived_leads').insert(
        branchLeads.map(l => ({
          id: uid(), archive_id: archiveId, original_lead_id: l.id,
          name: l.name, phone: l.phone, channel: l.channel, service: l.service,
          note: l.note, result: l.result, sale_amount: l.sale_amount,
          sold_at: l.sold_at || null,
          followup_snapshot: l.followup || null,
          followup_history: followUpEvents.filter(event => event.lead_id === l.id),
          appointment_at: l.appointment_at, entered_by: l.entered_by, date: l.date,
          edited_at: l.edited_at, last_note_at: l.last_note_at,
        }))
      )
      if (archiveError) throw new Error('Danışan/takip geçmişi arşivlenemedi. Şube silinmedi.')
    }

    // 3) Kullanıcıları arşive kopyala
    if (branchUsers.length > 0) {
      await supabase.from('archived_app_users').insert(
        branchUsers.map(u => ({
          id: uid(), archive_id: archiveId,
          username: u.full_name || u.email, role: u.role, is_trial: u.is_trial, trial_ends_at: u.trial_ends_at,
        }))
      )
    }

    // 4) Orijinal veriyi sil (leads -> lead_notes cascade ile gider, app_users, branch_services, branch)
    await supabase.from('leads').delete().eq('branch_id', id)
    await supabase.from('app_users').delete().eq('branch_id', id)
    await supabase.from('branch_services').delete().eq('branch_id', id)
    await supabase.from('branches').delete().eq('id', id)

    // 5) Yerel state'i güncelle
    setBranches(prev => prev.filter(b => b.id !== id))
    setLeads(prev => prev.filter(l => l.branch_id !== id))
    setUsers(prev => prev.filter(u => u.branch_id !== id))
    setBranchServices(prev => prev.filter(s => s.branch_id !== id))
  }
  async function addService(service) {
    const { data } = await supabase.from('branch_services').insert(service).select()
    if (data) setBranchServices(prev => [...prev, data[0]])
  }
  async function deleteService(id) {
    await supabase.from('branch_services').delete().eq('id', id)
    setBranchServices(prev => prev.filter(s => s.id !== id))
  }

  if (authLoading) return <p style={{ padding: 40, fontFamily: 'system-ui' }}>Yükleniyor...</p>
  if (!currentUser) return <Login onLogin={loginAndPersist} />
  if (!loaded) return <p style={{ padding: 40, fontFamily: 'system-ui' }}>Yükleniyor...</p>

  // Deneme süresi dolmuşsa panele hiç erişilmesin, sadece bilgi ekranı gösterilsin.
  // Süper admin (sistemin sahibi) hiçbir zaman deneme kilidine takılmaz.
  if (currentUser.role !== 'super_admin' && currentUser.is_trial && currentUser.trial_ends_at && new Date(currentUser.trial_ends_at) < new Date()) {
    const myBranch = branches.find(b => b.id === currentUser.branch_id)
    return <TrialExpired onLogout={logoutAndClear} trialEndsAt={currentUser.trial_ends_at} businessName={myBranch?.name} />
  }

  // Geriye dönük uyumluluk: izin objesi yoksa (eski veri) ya da eksikse (örn. Supabase
  // sütun varsayılanı boş obje döndürüyorsa), role alanına göre varsayılan izinlerle
  // BİRLEŞTİRİLİR — currentUser.permissions'taki her alan varsayılanı ezer, ama
  // permissions objesinde hiç olmayan/undefined alanlar için role varsayılanı kullanılır.
  const roleDefaultPerms = {
    can_see_phone: currentUser.role === 'super_admin' || currentUser.role === 'admin' || currentUser.role === 'manager',
    can_see_revenue: currentUser.role === 'super_admin' || currentUser.role === 'admin' || currentUser.role === 'manager',
    can_see_all_branches: currentUser.role === 'super_admin',
    can_add_lead: true,
    can_edit_any_lead: currentUser.role === 'super_admin' || currentUser.role === 'admin' || currentUser.role === 'manager',
    can_delete_lead: currentUser.role === 'super_admin' || currentUser.role === 'admin',
    can_manage_users: currentUser.role === 'super_admin' || currentUser.role === 'admin',
    can_manage_branches: currentUser.role === 'super_admin' || currentUser.role === 'admin',
    can_enter_ads_data: currentUser.role === 'super_admin' || currentUser.role === 'admin',
    can_edit_reminder_rules: currentUser.role === 'super_admin' || currentUser.role === 'admin' || currentUser.role === 'manager',
    can_export_data: currentUser.role === 'super_admin',
    can_see_calendar: true
  }
  const storedPerms = currentUser.permissions || {}
  const perms = { ...roleDefaultPerms }
  Object.keys(roleDefaultPerms).forEach(key => {
    if (storedPerms[key] !== undefined && storedPerms[key] !== null) perms[key] = storedPerms[key]
  })

  const isSuperAdmin = perms.can_see_all_branches && perms.can_manage_users && perms.can_manage_branches
  // "isStaff" artık ayrı bir rol değil - her ekran kendi spesifik iznine bakıyor.
  // canSeeOwnDataOnly: sadece kendi girdiği kaydı görme/listeleme kısıtı, "herkesin kaydını düzenleme" izni yoksa devreye girer
  const canSeeOwnDataOnly = !perms.can_edit_any_lead && !isSuperAdmin

  const relevantBranchId = isSuperAdmin && filterBranch !== 'all' ? filterBranch : currentUser.branch_id
  const currentBranchServices = branchServices.filter(s => s.branch_id === relevantBranchId)
  const activeBranches = branches.filter(b => b.active !== false)
  const leadFormBranchId = resolveLeadFormBranchId({ editingLead: editingLead || newProcessFrom, isSuperAdmin, filterBranch, currentUserBranchId: currentUser.branch_id, activeBranches })
  const leadFormServices = branchServices.filter(service => service.branch_id === leadFormBranchId)

  const scopedLeads = isSuperAdmin ? (filterBranch === 'all' ? leads : leads.filter(l => l.branch_id === filterBranch)) : leads.filter(l => l.branch_id === currentUser.branch_id)
  // Not: Personel artık şubedeki TÜM kayıtları görebiliyor (eskiden sadece kendi girdiğini görürdü).
  // Düzenleme yetkisi hâlâ ayrı kontrol ediliyor (bkz. canEditLead) - görme ve düzenleme farklı izinler.
  const visibleLeads = scopedLeads
  const scopedAds = isSuperAdmin ? (filterBranch === 'all' ? adsData : adsData.filter(a => a.branch_id === filterBranch)) : adsData.filter(a => a.branch_id === currentUser.branch_id)

  // Danışan ekranı için arama, durum filtresi ve öncelikli sıralama. Bu yalnızca
  // ekrandaki görünümü değiştirir; kayıtların kendisine veya raporlara dokunmaz.
  const { counts: clientStatusCounts, rows: clientRows } = clientListData(visibleLeads, { search: clientSearch, statusFilter: clientStatusFilter, sort: clientSort })

  function canEditLead(lead) {
    if (perms.can_edit_any_lead) return true
    const myName = currentUser.full_name || currentUser.email
    return lead.entered_by === myName
  }
  async function saveAppointmentResult(expected, values) {
    const lead = visibleLeads.find(item => item.id === expected.id)
    if (!lead || !canEditLead(lead)) throw new Error('Bu randevunun sonucunu düzenleme yetkiniz yok.')
    if (!canRecordAppointmentResult(lead) || lead.appointment_at !== expected.appointment_at || lead.branch_id !== expected.branch_id) {
      throw new Error(APPOINTMENT_RESULT_CHANGED)
    }
    const fields = appointmentResultFields(values)
    const { data, error } = await supabase.from('leads')
      .update({ ...fields, edited_at: new Date().toISOString() })
      .eq('id', lead.id)
      .eq('branch_id', lead.branch_id)
      .eq('result', 'Randevu aldı')
      .eq('appointment_at', expected.appointment_at)
      .select()
    if (error) throw new Error(leadWriteError(error))
    if (!data?.[0]) throw new Error(APPOINTMENT_RESULT_CHANGED)
    setLeads(previous => previous.map(item => item.id === lead.id ? data[0] : item))
  }
  function canDeleteLead() {
    return !!perms.can_delete_lead
  }
  function branchName(id) { return (branches.find(b => b.id === id) || {}).name || '—' }

  // Genel Bakışta her olay kendi gerçek iş gününe yazılır: Meta mesajı reklam
  // gününe, randevu appointment_at alanına, satış sold_at alanına göre.
  const now = new Date(`${turkeyDateString()}T12:00:00`)
  const currentPeriodStart = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)))
  const currentPeriodEnd = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)))
  const previousPeriodStart = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth() - 1, 1)))
  const previousMonthLastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate()
  const previousComparableDay = Math.min(now.getDate(), previousMonthLastDay)
  const previousPeriodEnd = turkeyDayStart(dateInputValue(new Date(now.getFullYear(), now.getMonth() - 1, previousComparableDay + 1)))

  // Ay devam ederken adil bir kıyas için bu ayın yalnızca geçen günleri,
  // önceki ayın aynı gün sayısıyla karşılaştırılır.
  const monthlyLeads = scopedLeads.filter(lead => isInDateWindow(lead.date, currentPeriodStart, currentPeriodEnd))
  const previousPeriodLeads = scopedLeads.filter(lead => isInDateWindow(lead.date, previousPeriodStart, previousPeriodEnd))
  const monthlyAppointments = appointmentsInPeriod(scopedLeads, currentPeriodStart, currentPeriodEnd)
  const previousPeriodAppointments = appointmentsInPeriod(scopedLeads, previousPeriodStart, previousPeriodEnd)
  const currentPeriodAds = scopedAds.filter(ad => isInDateWindow(ad.date, currentPeriodStart, currentPeriodEnd))
  const previousPeriodAds = scopedAds.filter(ad => isInDateWindow(ad.date, previousPeriodStart, previousPeriodEnd))
  const monthlySales = salesInPeriod(scopedLeads, currentPeriodStart, currentPeriodEnd)
  const previousPeriodSales = salesInPeriod(scopedLeads, previousPeriodStart, previousPeriodEnd)
  const monthlySalesSummary = summarizeSales(monthlySales)
  const metaBranches = isSuperAdmin && filterBranch === 'all' ? branches : branches.filter(b => b.id === relevantBranchId)
  const currentMetaReport = metaPeriodHealth({ health: metaHealth, branches: metaBranches, ads: scopedAds, start: currentPeriodStart, end: currentPeriodEnd, adsError })
  const previousMetaReport = metaPeriodHealth({ health: metaHealth, branches: metaBranches, ads: scopedAds, start: previousPeriodStart, end: previousPeriodEnd, adsError })
  const currentCampaignMessages = metaMessageBreakdown({ health: metaHealth, branches: metaBranches, start: currentPeriodStart, end: currentPeriodEnd })
  const currentPerformance = maskMetaPerformance(buildPeriodPerformance(monthlyAppointments, currentPeriodAds, monthlySales), currentMetaReport)
  const previousPerformance = maskMetaPerformance(buildPeriodPerformance(previousPeriodAppointments, previousPeriodAds, previousPeriodSales), previousMetaReport)
  const metaMessages = currentMetaReport.ready ? currentPerformance.metaMessages : null
  const metaSpend = currentPerformance.metaSpend
  const monthlyMetaAppointments = monthlyAppointments.filter(isMetaLead)
  const monthlyMetaSales = monthlySales.filter(isMetaLead)
  const { revenue, avgTicket, metaRevenue } = monthlySalesSummary
  const followUpWaiting = visibleLeads.reduce((count, lead) => {
    const reminder = staleness(
      lead,
      noteCountByLeadId[lead.id] || 0,
      reminderRuleMap[`${lead.branch_id}__${lead.result}`] || null
    )
    return count + (reminder && reminder.level !== 'cold' ? 1 : 0)
  }, 0)
  const noShow = monthlyAppointments.filter(l => l.result === 'Randevuya gelmedi')
  const notBought = monthlyAppointments.filter(l => l.result === 'Satın almadı')
  const noResponse = monthlyLeads.filter(l => l.result === 'Cevap yazıldı, müşteriden dönüş gelmedi')
  const arrived = monthlyAppointments.filter(l => ['Satın almadı', 'Müşteri oldu'].includes(l.result))
  const stats = {
    total: monthlyLeads.length,
    metaMessages,
    metaSales: monthlyMetaSales.length,
    ig: monthlyLeads.filter(l => l.channel === 'Instagram').length,
    wa: monthlyLeads.filter(l => l.channel === 'WhatsApp').length,
    organik: monthlyLeads.filter(l => l.channel === 'Organik').length,
    rate: metaMessages ? Math.round((monthlyMetaSales.length / metaMessages) * 100) : null,
    revenue, avgTicket, withAmountCount: monthlySalesSummary.withAmountCount,
    metaRoas: currentMetaReport.ready && metaSpend > 0 ? (metaRevenue / metaSpend).toFixed(1) : '—',
    followUpWaiting,
    appointed: monthlyMetaAppointments.length, arrived: arrived.length,
    noShowCount: noShow.length, notBoughtCount: notBought.length, noResponseCount: noResponse.length,
    pctAppointmentFromMeta: metaMessages ? Math.round((monthlyMetaAppointments.length / metaMessages) * 100) : null,
    pctMetaSalesFromMessages: metaMessages ? Math.round((monthlyMetaSales.length / metaMessages) * 100) : null,
    pctAppointed: monthlyLeads.length ? Math.round((monthlyAppointments.length / monthlyLeads.length) * 100) : 0,
    pctArrived: monthlyAppointments.length ? Math.round((arrived.length / monthlyAppointments.length) * 100) : 0,
    pctNoShow: monthlyAppointments.length ? Math.round((noShow.length / monthlyAppointments.length) * 100) : 0,
    pctNotBought: arrived.length ? Math.round((notBought.length / arrived.length) * 100) : 0,
    pctNoResponse: monthlyLeads.length ? Math.round((noResponse.length / monthlyLeads.length) * 100) : 0,
  }

  const makeComparisonMetric = (label, current, previous, formatter) => ({
    label,
    current: Number.isFinite(current) ? formatter(current) : '—',
    previous: Number.isFinite(previous) ? formatter(previous) : '—',
    delta: relativePercentChange(current, previous),
    isNew: Number.isFinite(current) && current > 0 && Number.isFinite(previous) && previous === 0,
  })
  const revenueChange = relativePercentChange(currentPerformance.revenue, previousPerformance.revenue)
  const appointmentChange = relativePercentChange(currentPerformance.appointments, previousPerformance.appointments)
  const customerChange = relativePercentChange(currentPerformance.customers, previousPerformance.customers)
  const roasChange = relativePercentChange(currentPerformance.metaRoas, previousPerformance.metaRoas)
  const appointmentRateChange = Number.isFinite(currentPerformance.appointmentRate) && Number.isFinite(previousPerformance.appointmentRate)
    ? Math.round(currentPerformance.appointmentRate - previousPerformance.appointmentRate)
    : null
  const salesRateChange = Number.isFinite(currentPerformance.salesRate) && Number.isFinite(previousPerformance.salesRate)
    ? Math.round(currentPerformance.salesRate - previousPerformance.salesRate)
    : null
  const noShowRateChange = Number.isFinite(currentPerformance.noShowRate) && Number.isFinite(previousPerformance.noShowRate)
    ? Math.round(currentPerformance.noShowRate - previousPerformance.noShowRate)
    : null
  const hasPreviousPerformance = previousPeriodLeads.length > 0 || previousPeriodAppointments.length > 0 || previousPeriodSales.length > 0 || previousPeriodAds.length > 0
  const movementCandidates = [
    { label: 'Randevu sayısı', delta: appointmentChange },
    { label: 'Satış sayısı', delta: customerChange },
    ...(perms.can_see_revenue ? [
      { label: 'Ciro', delta: revenueChange },
      { label: 'Meta ROAS', delta: roasChange },
    ] : []),
  ].filter(item => item.delta != null)
  const strongestGain = [...movementCandidates].filter(item => item.delta > 0).sort((a, b) => b.delta - a.delta)[0]
  const strongestDecline = [...movementCandidates].filter(item => item.delta < 0).sort((a, b) => a.delta - b.delta)[0]
  const noShowWorsened = noShowRateChange != null && noShowRateChange >= 2
  const healthSignals = movementCandidates.filter(item => Math.abs(item.delta) >= 3).map(item => Math.sign(item.delta))
  if (noShowWorsened) healthSignals.push(-1)
  const healthScore = healthSignals.reduce((sum, value) => sum + value, 0)
  const performanceStatus = !hasPreviousPerformance ? 'waiting' : healthScore > 0 ? 'positive' : healthScore < 0 ? 'warning' : 'neutral'
  const gainText = !hasPreviousPerformance
    ? 'Önceki dönemde karşılaştırılabilir veri bulunmuyor.'
    : strongestGain
      ? `${strongestGain.label} önceki döneme göre %${strongestGain.delta} arttı.`
      : 'Ana göstergeler önceki döneme yakın seviyede.'
  const riskText = noShowWorsened
    ? `Randevuya gelmeme oranı %${Math.round(previousPerformance.noShowRate)} seviyesinden %${Math.round(currentPerformance.noShowRate)} seviyesine çıktı.`
    : strongestDecline
      ? `${strongestDecline.label} önceki döneme göre %${Math.abs(strongestDecline.delta)} geriledi.`
      : followUpWaiting > 0
        ? `${followUpWaiting} danışan için takip aksiyonu bekliyor.`
        : 'Belirgin bir kayıp sinyali görünmüyor.'
  const actionText = noShowWorsened
    ? 'Gelmeyen danışanları bugün arayın; yeni tarih veya nedeni mutlaka kaydedin.'
    : appointmentRateChange != null && appointmentRateChange <= -2
      ? 'Meta mesajlarından randevuya dönüşmeyen kayıtları ve ilk cevap hızını kontrol edin.'
      : salesRateChange != null && salesRateChange <= -2
        ? 'Görüşmeye gelip satın almayan danışanların notlarını ve itiraz nedenlerini inceleyin.'
        : followUpWaiting > 0
          ? 'Önce gecikmiş takipleri tamamlayın; gün sonunda bekleyen sayısını yeniden kontrol edin.'
          : 'İyi çalışan süreci koruyup günlük kayıt ve takip disiplinini sürdürün.'
  const daysInCurrentMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const projectedRevenue = perms.can_see_revenue && currentPerformance.revenue > 0
    ? Math.round((currentPerformance.revenue / Math.max(now.getDate(), 1)) * daysInCurrentMonth)
    : null
  const performanceComparison = {
    status: performanceStatus,
    currentLabel: `1–${now.getDate()} ${MONTH_NAMES[now.getMonth()]}`,
    previousLabel: `1–${previousComparableDay} ${MONTH_NAMES[previousPeriodStart.getMonth()]}`,
    forecast: projectedRevenue ? fmtTL(projectedRevenue) : null,
    gain: gainText,
    risk: riskText,
    riskLevel: (noShowWorsened || strongestDecline) ? 'warning' : 'neutral',
    action: actionText,
    metrics: [
      ...(perms.can_see_revenue ? [makeComparisonMetric('Ciro', currentPerformance.revenue, previousPerformance.revenue, fmtTL)] : []),
      makeComparisonMetric('Randevu', currentPerformance.appointments, previousPerformance.appointments, value => Number(value).toLocaleString('tr-TR')),
      makeComparisonMetric('Satış', currentPerformance.customers, previousPerformance.customers, value => Number(value).toLocaleString('tr-TR')),
      ...(perms.can_see_revenue ? [makeComparisonMetric('Meta ROAS', currentPerformance.metaRoas, previousPerformance.metaRoas, value => `${Number(value).toFixed(1)}x`)] : []),
    ],
  }

  const visibleNavItems = NAV_ITEMS.filter(item => item.show(perms, isSuperAdmin, canSeeOwnDataOnly))
  const branchLabel = isSuperAdmin ? 'süper admin · tüm şubeler' : `${branchName(currentUser.branch_id)}`
  const trialDaysLeft = (!isSuperAdmin && currentUser.is_trial && currentUser.trial_ends_at)
    ? Math.ceil((new Date(currentUser.trial_ends_at).getTime() - Date.now()) / 86400000)
    : null

  return (
    <div style={{ fontFamily: "'DM Sans', Inter, system-ui, sans-serif", display: 'flex', flexDirection: isMobile ? 'column' : 'row', background: T.bg, minHeight: '100vh', width: '100%', maxWidth: '100vw', overflowX: 'hidden' }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; }
        html, body { overflow-x: hidden; max-width: 100%; }
        select, input, textarea { font-family: 'Inter', system-ui, sans-serif; max-width: 100%; }
        select option { background: #fff; color: ${T.text}; }
        button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid ${T.primary}; outline-offset: 1px; }
        ::placeholder { color: ${T.textFaint}; }
        img, svg, canvas { max-width: 100%; }
      `}</style>

      {isMobile ? (
        <MobileTopBar currentUser={currentUser} branchLabel={branchLabel} onLogout={logoutAndClear} trialDaysLeft={trialDaysLeft}
          onShowAnnouncements={() => setShowProductUpdates(true)} hasUnreadAnnouncements={hasUnreadAnnouncements} />
      ) : (
        <SidebarNav items={visibleNavItems} activeTab={activeTab} onSelect={setActiveTab} currentUser={currentUser}
          isSuperAdmin={isSuperAdmin} canSeeOwnDataOnly={canSeeOwnDataOnly} branchLabel={branchLabel} onLogout={logoutAndClear} onQuickAction={(key) => {
            setActiveTab(key)
            if (key === 'clients') { setEditingLead(null); setNewProcessFrom(null); setIsLeadFormOpen(true) }
          }} trialDaysLeft={trialDaysLeft} onShowAnnouncements={() => setShowProductUpdates(true)} hasUnreadAnnouncements={hasUnreadAnnouncements} />
      )}

<div style={getPageWrapStyle(isMobile)} className="page-wrap">
        {isMobile && showMobileMore ? (
          <MobileMoreSheet items={visibleNavItems} onSelect={(key) => { setActiveTab(key); setShowMobileMore(false) }} onLogout={logoutAndClear} />
        ) : (
        <>
        {isSuperAdmin && (
          <div style={{ marginBottom: '1.5rem' }}>
            <select value={filterBranch} onChange={e => setFilterBranch(e.target.value)} style={{ ...inputStyle, width: isMobile ? '100%' : 240, fontWeight: 600 }}>
              <option value="all">Tüm şubeler (toplu rapor)</option>
              {branches.filter(b => b.active !== false).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        )}

        {activeTab === 'overview' && (
          <div>
            <h1 style={{ fontSize: 26, fontWeight: 800, color: T.text, margin: '0 0 4px', letterSpacing: '-0.01em' }}>Genel Bakış</h1>
            <p style={{ fontSize: 13.5, color: T.textSoft, margin: '0 0 20px' }}>
              {isSuperAdmin && filterBranch === 'all' ? 'Tüm şubeler (toplu rapor)' : branchName(isSuperAdmin ? filterBranch : currentUser.branch_id)}
              {' · '}{now.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })} · Randevu ve satış kendi gerçekleşme tarihine göre
            </p>
            <MetaDataHealth report={currentMetaReport} onReview={perms.can_enter_ads_data ? () => setActiveTab('ads') : undefined} />
            <StaleAlerts leads={visibleLeads} canSeePhone={perms.can_see_phone} currentUserName={currentUser.full_name || currentUser.email} isStaff={canSeeOwnDataOnly} noteCountMap={noteCountByLeadId} ruleMap={reminderRuleMap} onViewAll={() => setActiveTab('opportunities')} />

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: 14,
              marginBottom: 18
            }}>
              <StatCard icon={<Wallet size={20} />} label="Bu ayki ciro" value={perms.can_see_revenue ? fmtTL(stats.revenue) : 'Gizli'} subtitle={perms.can_see_revenue ? 'Bu ay gerçekleşen satışlar' : 'Ciro görüntüleme yetkisi gerekli'} color="green" />
              <StatCard icon={<TrendingUp size={20} />} label="Ortalama satış" value={perms.can_see_revenue ? fmtTL(stats.avgTicket) : 'Gizli'} subtitle={perms.can_see_revenue ? (stats.withAmountCount ? `${stats.withAmountCount} satış tutarına göre` : 'Satış tutarı henüz yok') : 'Ciro görüntüleme yetkisi gerekli'} color="blue" />
              <StatCard icon={<Megaphone size={20} />} label="Meta ROAS" value={perms.can_see_revenue ? (stats.metaRoas === '—' ? '—' : `${stats.metaRoas}x`) : 'Gizli'} subtitle={perms.can_see_revenue ? (!currentMetaReport.ready ? 'Meta verisi eksik' : currentMetaReport.provisional ? 'Bugün geçici · son çekime göre' : 'Meta cirosu / reklam harcaması') : 'Ciro görüntüleme yetkisi gerekli'} color="violet" />
              <StatCard icon={<ClipboardList size={20} />} label="Takip bekleyen" value={followUpError ? '—' : stats.followUpWaiting} subtitle={followUpError ? 'Takip verisi okunamadı' : 'Bugün ve geciken takipler'} color="amber" />
            </div>

            {perms.can_see_revenue && <SalesDateNotice sales={monthlySales} />}
            <PerformancePulse comparison={performanceComparison} isMobile={isMobile} />

            <div style={{ ...sectionGridStyle, gridTemplateColumns: isMobile ? '1fr' : 'minmax(0, 1.35fr) minmax(280px, .65fr)' }}>
              <FunnelSection stats={stats} isMobile={isMobile} />
              <LossAnalysis stats={stats} />
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: (perms.can_see_revenue && perms.can_enter_ads_data && !isMobile) ? '1fr 1fr' : '1fr',
              gap: 16,
              marginBottom: 16
            }}>
              {perms.can_see_revenue && (
                <div style={{ ...cardStyle, padding: '1.1rem' }}>
                  <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 4px', fontWeight: 800 }}>Hizmete göre ciro</p>
                  <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>Kayıt açılışı hangi ayda olursa olsun, bu ay gerçekleşen satışlar.</p>
                  <RevenueByServiceChart leads={monthlySales} services={isSuperAdmin && filterBranch === 'all' ? Array.from(new Map(branchServices.map(service => [service.name, service])).values()) : currentBranchServices} />
                </div>
              )}
              {perms.can_enter_ads_data && (
                <div style={{ ...cardStyle, padding: '1.1rem' }}>
                  <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 4px', fontWeight: 800 }}>Meta reklam özeti</p>
                  <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>Bu ayın harcama, mesaj, Meta kaynaklı satış ve ROAS sonucu.</p>
                  <AdsPerformanceTable adsData={scopedAds} leads={monthlySales} isMobile={isMobile} metaReady={currentMetaReport.ready} canSeeRevenue={perms.can_see_revenue} messageBreakdown={currentCampaignMessages} />
                </div>
              )}
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: isMobile ? '1fr' : 'minmax(280px, .8fr) minmax(360px, 1.2fr)',
              gap: 16,
              marginBottom: 16
            }}>
              <div style={{ ...cardStyle, padding: '1.1rem' }}>
                <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 4px', fontWeight: 800 }}>Kaynak dağılımı</p>
                <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>Bu ay açılan kayıtların kaynağı.</p>
                <ChannelDonut leads={monthlyLeads} />
              </div>
              <div style={{ ...cardStyle, padding: '1.1rem' }}>
                <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 4px', fontWeight: 800 }}>Günlük kayıt trendi</p>
                <p style={{ fontSize: 12, color: T.textSoft, margin: '0 0 12px' }}>Bu ay her gün sisteme girilen yeni danışan sayısı.</p>
                <MonthlyTrendChart leads={monthlyLeads} />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: (isSuperAdmin && filterBranch === 'all' && !isMobile) ? '2fr 1fr' : '1fr', gap: 16 }}>
              <div style={{ ...cardStyle, padding: '1.1rem', minWidth: 0, overflow: 'hidden' }}>
                <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 14px', fontWeight: 700 }}>Son Görüşmeler</p>
                <RecentLeadsTable leads={visibleLeads} canSeePhone={perms.can_see_phone} showBranch={isSuperAdmin && filterBranch === 'all'} branchNameFn={branchName} isMobile={isMobile} />
              </div>
              {isSuperAdmin && filterBranch === 'all' && (
                <div style={{ ...cardStyle, padding: '1.1rem' }}>
                  <p style={{ fontSize: 14.5, color: T.text, margin: '0 0 14px', fontWeight: 700 }}>Şubeler</p>
                  <BranchesOverview branches={branches} leads={leads} />
                </div>
              )}
            </div>
          </div>
               )}

        {activeTab === 'opportunities' && (
          <OpportunitiesTab
            leads={visibleLeads}
            leadNotes={leadNotes}
            noteCountMap={noteCountByLeadId}
            rules={reminderRules}
            ruleMap={reminderRuleMap}
            canEditRules={perms.can_edit_reminder_rules}
            isSuperAdmin={isSuperAdmin}
            filterBranch={filterBranch}
            activeBranches={activeBranches}
            branchName={branchName}
            onSaveRule={saveReminderRule}
            canSeePhone={perms.can_see_phone}
            onOpenLead={(lead) => { setNewProcessFrom(null); setEditingLead(lead); setIsLeadFormOpen(true); setActiveTab('clients') }}
            users={users} currentUser={currentUser} canEditAny={perms.can_edit_any_lead} canEditLead={canEditLead} canSeeRevenue={perms.can_see_revenue}
            followUpEvents={followUpEvents} onSaveFollowUp={saveFollowUp} followUpError={followUpError}
          />
        )}

        {activeTab === 'clients' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', flexDirection: isMobile ? 'column' : 'row', gap: 12, marginBottom: 18 }}>
              <div>
                <h1 style={{ fontSize: 24, fontWeight: 800, color: T.text, margin: 0, letterSpacing: '-0.025em' }}>Danışanlar</h1>
                <p style={{ margin: '4px 0 0', color: T.textSoft, fontSize: 13 }}>
                  {isSuperAdmin && filterBranch === 'all' ? 'Tüm şubelerdeki müşteri süreçleri' : 'Müşteri süreçlerini ve günlük aksiyonları yönetin'}
                </p>
              </div>
              {perms.can_add_lead && (
                <button type="button" onClick={() => {
                  if (isLeadFormOpen || editingLead) { setEditingLead(null); setNewProcessFrom(null); setIsLeadFormOpen(false) }
                  else { setNewProcessFrom(null); setIsLeadFormOpen(true) }
                }} style={{
                  display: 'inline-flex', alignItems: 'center', gap: 7, padding: '10px 14px', border: 'none', borderRadius: 10,
                  background: T.primary, color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer', boxShadow: '0 9px 18px rgba(111,97,217,.22)',
                }}>
                  {isLeadFormOpen || editingLead ? <X size={16} /> : <Plus size={16} />}
                  {editingLead ? 'Düzenlemeyi kapat' : (isLeadFormOpen ? 'Formu kapat' : 'Yeni görüşme')}
                </button>
              )}
            </div>

            {perms.can_add_lead && (isLeadFormOpen || editingLead) && (
              <div style={{ marginBottom: 18 }}>
                <LeadForm onAdd={addLead} onUpdate={updateLead} onDelete={deleteLead} canDelete={canDeleteLead()} currentUser={currentUser} editing={editingLead} newProcessFrom={newProcessFrom}
                  onStartNewProcess={(lead) => { setNewProcessFrom(lead); setEditingLead(null); setIsLeadFormOpen(true) }}
                  onCancelEdit={() => { setEditingLead(null); setNewProcessFrom(null); setIsLeadFormOpen(false) }}
                  onSaved={() => { setEditingLead(null); setNewProcessFrom(null); setIsLeadFormOpen(false) }}
                  services={leadFormServices} isMobile={isMobile}
                  targetBranchId={leadFormBranchId}
                  targetBranchName={branchName(leadFormBranchId)}
                  isSuperAdmin={isSuperAdmin}
                  notesForLead={editingLead ? leadNotes.filter(n => n.lead_id === editingLead.id) : []}
                  existingLeads={visibleLeads}
                  canOpenExisting={canEditLead}
                  onFoundExisting={(lead) => { if (canEditLead(lead)) { setNewProcessFrom(null); setEditingLead(lead); setIsLeadFormOpen(true) } }}
                />
              </div>
            )}

            <div style={{ ...cardStyle, padding: isMobile ? '14px' : '18px', overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', flexDirection: isMobile ? 'column' : 'row', gap: 12, marginBottom: 14 }}>
                <div style={{ position: 'relative', width: isMobile ? '100%' : 330 }}>
                  <Search size={17} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: T.textFaint }} />
                  <input value={clientSearch} onChange={e => setClientSearch(e.target.value)} placeholder="İsim, telefon, hizmet veya not ara"
                    style={{ ...inputStyle, width: '100%', paddingLeft: 37, fontSize: 13 }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 12.5, color: T.textSoft, whiteSpace: 'nowrap' }}><strong style={{ color: T.text }}>{clientRows.length}</strong> kayıt gösteriliyor</span>
                  <select value={clientSort} onChange={e => setClientSort(e.target.value)} style={{ ...inputStyle, padding: '8px 10px', width: 'auto', fontSize: 12.5, fontWeight: 600 }}>
                    <option value="priority">Önceliğe göre</option>
                    <option value="newest">En yeni kayıtlar</option>
                  </select>
                  {(isSuperAdmin || perms.can_export_data) && (
                    <ExportButtons
                      rows={leadsToExportRows(clientRows, branchName, isSuperAdmin && filterBranch === 'all')}
                      baseFilename={`danisanlar-${new Date().toISOString().slice(0, 10)}`}
                      sheetName="Danışanlar"
                    />
                  )}
                </div>
              </div>

              <ClientStatusFilters counts={clientStatusCounts} total={visibleLeads.length} selected={clientStatusFilter} onSelect={setClientStatusFilter} />
              <MissingSaleAmountNotice count={clientStatusCounts.missing_amount || 0} filtered={clientStatusFilter === 'missing_amount'} onFilter={() => setClientStatusFilter('missing_amount')} />

              {clientRows.length === 0 ? (
                <div style={{ padding: '34px 8px', textAlign: 'center', color: T.textSoft, fontSize: 13 }}>
                  Bu arama veya filtreye uygun danışan bulunamadı.
                </div>
              ) : (
                <div style={{ overflowX: isMobile ? 'visible' : 'auto' }}>
                  {!isMobile && (
                    <div style={{
                      display: 'grid', gridTemplateColumns: (isSuperAdmin && filterBranch === 'all') ? '0.82fr 1.35fr 1.05fr 1.05fr 1.15fr .7fr .46fr' : '1.4fr 1.1fr 1.1fr 1.15fr .72fr .48fr',
                      gap: 12, minWidth: 790, padding: '0 0 10px', borderBottom: `1px solid ${T.border}`, color: T.textFaint, fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.055em',
                    }}>
                      {(isSuperAdmin && filterBranch === 'all') && <span>Şube</span>}
                      <span>Danışan</span><span>Hizmet / kanal</span><span>Durum</span><span>Sonraki adım</span><span>Tutar</span><span />
                    </div>
                  )}
                  {clientRows.map(lead => (
                    <LeadRow key={lead.id} lead={lead} canSeePhone={perms.can_see_phone} canEdit={canEditLead(lead)}
                      onEdit={(selected) => { setNewProcessFrom(null); setEditingLead(selected); setIsLeadFormOpen(true) }}
                      showBranch={isSuperAdmin && filterBranch === 'all'} branchName={branchName(lead.branch_id)} isMobile={isMobile}
                      noteCount={noteCountByLeadId[lead.id] || 0} rule={reminderRuleMap[`${lead.branch_id}__${lead.result}`] || null} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'appointments' && perms.can_see_calendar && (
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: '0 0 18px' }}>Randevular</h1>
            <AppointmentCalendar key={filterBranch} leads={visibleLeads} canSeePhone={perms.can_see_phone} currentUserName={currentUser.full_name || currentUser.email} isStaff={canSeeOwnDataOnly} showBranch={isSuperAdmin && filterBranch === 'all'} branchNameFn={branchName} isMobile={isMobile} canEditLead={canEditLead} onSaveResult={saveAppointmentResult} />
          </div>
        )}

        {activeTab === 'reports' && perms.can_see_revenue && (
          <ReportsDashboard
            leads={scopedLeads}
            adsData={scopedAds}
            services={isSuperAdmin && filterBranch === 'all' ? Array.from(new Map(branchServices.map(service => [service.name, service])).values()) : currentBranchServices}
            isMobile={isMobile}
            canExport={isSuperAdmin || perms.can_export_data}
            branchName={branchName}
            showBranch={isSuperAdmin && filterBranch === 'all'}
            reportScopeLabel={isSuperAdmin && filterBranch === 'all' ? 'Tüm şubeler' : branchName(isSuperAdmin ? filterBranch : currentUser.branch_id)}
            metaHealth={metaHealth} metaBranches={metaBranches} adsError={adsError}
            onReviewMeta={perms.can_enter_ads_data ? () => setActiveTab('ads') : undefined}
          />
        )}

        {activeTab === 'ads' && perms.can_enter_ads_data && (
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: '0 0 18px' }}>Reklam Kaynakları</h1>
            {isSuperAdmin ? (
              <AdsBranchSelector branches={activeBranches} selectedBranch={adsSelectedBranch} onSelectBranch={setAdsSelectedBranch} isMobile={isMobile} />
            ) : (
              <AdsBranchSelector branches={activeBranches.filter(b => b.id === currentUser.branch_id)} selectedBranch={currentUser.branch_id} onSelectBranch={() => {}} isMobile={isMobile} />
            )}
            {(isSuperAdmin ? adsSelectedBranch : currentUser.branch_id) && (
              <MetaConnectionPanel key={isSuperAdmin ? adsSelectedBranch : currentUser.branch_id}
                branchId={isSuperAdmin ? adsSelectedBranch : currentUser.branch_id} branchName={branchName(isSuperAdmin ? adsSelectedBranch : currentUser.branch_id)}
                healthReport={metaPeriodHealth({ health: metaHealth, branches: branches.filter(b => b.id === (isSuperAdmin ? adsSelectedBranch : currentUser.branch_id)), ads: adsData, start: currentPeriodStart, end: currentPeriodEnd, adsError })}
                onSynced={refreshMetaData} />
            )}
          </div>
        )}

        {activeTab === 'settings' && (
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: '0 0 18px' }}>Ayarlar</h1>
            {!isSuperAdmin && (
              <OnlineBookingLinkCard branchId={currentUser.branch_id} branchName={branchName(currentUser.branch_id)} />
            )}
            {isSuperAdmin && <BranchBookingLinksPanel branches={activeBranches} isMobile={isMobile} />}
            {perms.can_manage_branches && <BranchManagement branches={branches} onAdd={addBranch} onToggleActive={toggleBranchActive} onDelete={deleteBranch} onSaveWorkingHours={saveWorkingHours} />}
            {!isSuperAdmin && !canSeeOwnDataOnly && (
              <BranchServiceManager
                services={currentBranchServices}
                branchId={currentUser.branch_id}
                branchName={branchName(currentUser.branch_id)}
                onAdd={addService}
                onDelete={deleteService}
              />
            )}
            {isSuperAdmin && <UserManagement users={users} onToggle={toggleActive} onAdd={addUser} onDelete={deleteUser} onChangePassword={changeUserPassword} onChangeName={changeUserName} onChangeEmail={changeUserEmail} branches={activeBranches} templates={templates} isMobile={isMobile} currentUserId={currentUser.id} isSuperAdmin={isSuperAdmin} />}
          </div>
        )}

        {activeTab === 'admin' && isSuperAdmin && (
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: T.text, margin: '0 0 18px' }}>Yönetim</h1>
            <SubscriptionManager users={users} branches={branches} onExtend={extendTrial} onGrantUnlimited={grantUnlimitedAccess} />
            <PermissionTemplateManager isMobile={isMobile} />
            <SecurityNotice isAdmin={isSuperAdmin} />
          </div>
        )}
        </>
        )}
      </div>

      {isMobile && (
        <BottomTabBar
          items={visibleNavItems}
          activeTab={activeTab}
          isMoreActive={showMobileMore}
          onSelect={(key) => { setActiveTab(key); setShowMobileMore(false) }}
          onMoreClick={() => setShowMobileMore(true)}
        />
      )}

      {showProductUpdates && (
        <ProductUpdatesModal
          isMobile={isMobile}
          onRemindLater={() => setShowProductUpdates(false)}
          onAcknowledge={acknowledgeProductUpdates}
        />
      )}
    </div>
  )
}
