import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, BellRing, CalendarDays, Check, Clock3, LayoutDashboard, Link2, MessageCircle, UsersRound } from 'lucide-react'
import Layout from '../components/Layout.jsx'
import ReferenceLogo from '../components/ReferenceLogo.jsx'
import { references } from '../data/siteData.js'
import usePageMeta from '../usePageMeta.js'

const DEMO_URL = 'https://wa.me/905336153445?text=Merhaba%2C%20M%C3%BC%C5%9Fteri%20Takip%20i%C3%A7in%20canl%C4%B1%20demo%20planlamak%20istiyorum.'

const previewViews = {
  overview: {
    label: 'Genel Bakış', icon: LayoutDashboard, title: 'Bu ayın özeti',
    metrics: [['Görüşme kaydı', '128'], ['Randevu', '46'], ['Satış', '18']],
    listTitle: 'Satış hunisi',
    funnel: [['Görüşme', 128], ['Randevu', 46], ['Satış', 18]],
  },
  followup: {
    label: 'Takip Merkezi', icon: BellRing, title: 'Bugünün takip sırası',
    metrics: [['Takip bekleyen', '12'], ['Bugün', '5'], ['Geciken', '2']],
    listTitle: 'Sıradaki aksiyonlar',
    rows: [['Randevu alınamadı', 'Uygun saatleri paylaş', 'Bugün'], ['Randevuya gelmedi', 'Yeni tarih öner', 'Bugün'], ['Satın almadı', 'Görüşme sonucunu kaydet', 'Yarın']],
  },
  calendar: {
    label: 'Randevular', icon: CalendarDays, title: 'Randevu takvimi',
    metrics: [['Bugün', '6'], ['Bu hafta', '24'], ['Online kayıt', '4']],
    listTitle: 'Bugünkü randevular',
    rows: [['10.00', 'İlk görüşme', 'Planlandı'], ['13.30', 'Hizmet görüşmesi', 'Online'], ['16.00', 'Danışan görüşmesi', 'Planlandı']],
  },
}

const capabilities = [
  { icon: UsersRound, title: 'İlk mesajdan itibaren kayıt altında', text: 'Randevu henüz alınmamış olsa bile danışanı kaydedin. Telefonu, geliş kaynağını ve görüşme notlarını aynı kayıtta tutun.' },
  { icon: BellRing, title: 'Kime, ne zaman döneceğiniz belli', text: 'Randevuya gelmeyenleri ve gelip satın almayanları ayırın. Takip Merkezi’nde sonraki görüşmeyi planlayın ve sorumlusunu belirleyin.' },
  { icon: Link2, title: 'İşletmenize özel randevu bağlantısı', text: 'Müşterileriniz bağlantınızı açıp müsait saatlerden seçim yapsın. Randevu takviminize doğrudan düşsün.' },
  { icon: BarChart3, title: 'Reklam ve satış aynı ekranda', text: 'Meta reklam harcaması ve reklam mesajlarını panelde izleyin. Randevu, satış ve ciro verileriyle işletmenizin performansını değerlendirin.' },
]

function PanelPreview() {
  const [view, setView] = useState('overview')
  const active = previewViews[view]

  return (
    <div className="showcase-preview" aria-label="Etkileşimli panel önizlemesi">
      <div className="showcase-preview-bar">
        <span className="showcase-preview-brand"><span aria-hidden="true">M</span> Müşteri Takip</span>
        <span className="showcase-preview-sample">Örnek veriler</span>
      </div>
      <div className="showcase-preview-tabs" role="group" aria-label="Önizleme ekranı seçin">
        {Object.entries(previewViews).map(([key, { label, icon: Icon }]) => (
          <button key={key} type="button" aria-pressed={key === view} aria-controls="showcase-preview-screen" onClick={() => setView(key)}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <div className="showcase-preview-screen" id="showcase-preview-screen" aria-live="polite">
        <h2>{active.title}</h2>
        <dl className="showcase-metrics">
          {active.metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="showcase-preview-detail">
          <h3>{active.listTitle}</h3>
          {active.funnel ? (
            <ul className="showcase-funnel">
              {active.funnel.map(([label, count]) => <li key={label}><span>{label}</span><span className="showcase-funnel-track" aria-hidden="true"><span style={{ width: `${100 * count / active.funnel[0][1]}%` }} /></span><strong>{count}</strong></li>)}
            </ul>
          ) : (
            <ul className="showcase-preview-rows">
              {active.rows.map(([title, text, status]) => <li key={title}><span><strong>{title}</strong><small>{text}</small></span><span className="showcase-preview-status">{status}</span></li>)}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export default function LandingPage() {
  usePageMeta(null, 'Müşteri Takip ile görüşmeleri, randevuları, takipleri ve reklam performansını tek panelden yönetin. Kredi kartı olmadan 30 gün ücretsiz deneyin.')

  return (
    <Layout>
      <main className="showcase-home">
        <section className="showcase-hero">
          <div className="container showcase-hero-grid">
            <div className="showcase-hero-copy">
              <span className="showcase-eyebrow">Hizmet işletmeleri için müşteri yönetimi</span>
              <h1>İlk mesajdan satışa,<br /> <em>takip sizde.</em></h1>
              <p>Görüşmeleri, randevuları ve satışları tek panelde yönetin. Ekibiniz kime ne zaman döneceğini, siz de hangi görüşmelerin satışa dönüştüğünü görün.</p>
              <div className="showcase-actions">
                <Link to="/deneme" className="showcase-button showcase-button-primary">30 Gün Ücretsiz Dene</Link>
                <a href={DEMO_URL} target="_blank" rel="noreferrer" className="showcase-button showcase-button-quiet"><MessageCircle size={18} aria-hidden="true" /> Canlı demo planla</a>
              </div>
              <ul className="showcase-assurances"><li><Check size={17} aria-hidden="true" /> Kredi kartı gerekmez</li><li><Check size={17} aria-hidden="true" /> Kurulum desteği dahil</li></ul>
            </div>
            <PanelPreview />
          </div>
        </section>

        <section className="showcase-references" aria-labelledby="showcase-references-title">
          <div className="container">
            <h2 id="showcase-references-title">Müşteri Takip’i kullanan işletmeler</h2>
            <div className="showcase-reference-grid">{references.map(item => <ReferenceLogo key={item.name} item={item} />)}</div>
          </div>
        </section>

        <section className="container showcase-workflow" aria-labelledby="showcase-workflow-title">
          <div className="showcase-section-intro">
            <span className="showcase-eyebrow">Günlük iş akışı</span>
            <h2 id="showcase-workflow-title">Her görüşmenin bir sonraki adımı belli olsun.</h2>
            <p>Talebi kaydedin, dönüşü planlayın ve sonucu görün. Ekip değişse de müşterinin görüşme geçmişi aynı yerde kalsın.</p>
            <Link to="/ozellikler" className="showcase-text-link">Tüm özellikleri incele</Link>
          </div>
          <div className="showcase-capabilities">
            {capabilities.map(({ icon: Icon, title, text }) => (
              <article key={title}><span className="showcase-icon"><Icon size={22} aria-hidden="true" /></span><div><h3>{title}</h3><p>{text}</p></div></article>
            ))}
          </div>
        </section>

        <section className="container showcase-trial-wrap" id="ucretsiz-deneme" aria-labelledby="ucretsiz-deneme-baslik">
          <div className="showcase-trial">
            <div>
              <span className="showcase-eyebrow"><Clock3 size={16} aria-hidden="true" /> Kredi kartı gerektirmez</span>
              <h2 id="ucretsiz-deneme-baslik">Müşteri Takip’i 30 gün ücretsiz deneyin.</h2>
              <p>Ekibinizle ilk görüşmeleri kaydedin. Randevu ve satış sürecinizi kendi işletmenizin verileriyle takip edin.</p>
            </div>
            <div className="showcase-trial-actions">
              <Link to="/deneme" className="showcase-button showcase-button-primary">30 Gün Ücretsiz Dene</Link>
              <Link to="/fiyatlar" className="showcase-text-link">Paket ve fiyat detayları</Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  )
}
