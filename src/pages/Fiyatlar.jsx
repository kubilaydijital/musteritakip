import { Link } from 'react-router-dom'
import Layout from '../components/Layout.jsx'
import usePageMeta from '../usePageMeta.js'
import { Check, Sparkles } from 'lucide-react'

const INCLUDED = [
  'Sınırsız randevu ve müşteri kaydı',
  'Otomatik hatırlatma sistemi (Fırsatlar)',
  'Meta reklam performans entegrasyonu',
  'AI destekli görüşme ipuçları',
  'Fotoğrafla not tarama (AI)',
  'Online randevu sayfası',
  'WhatsApp hızlı mesaj şablonları',
  'Excel/CSV dışa aktarma',
  '1 şube, 5 kullanıcıya kadar',
]

const SETUP_INCLUDED = [
  'İşletmenize özel sistem kurulumu',
  'Meta reklam bağlantısı',
  'WhatsApp şablonlarının hazırlanması',
  'Personel hesaplarının oluşturulması',
  'Yönetici eğitimi',
]

const AUDIENCE = ['Güzellik Merkezi', 'Kuaför', 'Klinik', 'Diyetisyen', 'Danışmanlık']

export default function Fiyatlar() {
  usePageMeta('Fiyatlar', 'Müşteri Takip’i 30 gün ücretsiz deneyin. Profesyonel planı ve işletmeye özel başlangıç paketini inceleyin.')
  return (
    <Layout>
      <main className="page">
        <section className="container page-hero">
          <span className="page-no">Fiyatlar</span>
          <h1>Önce deneyin, sonra karar verin.</h1>
          <p>İlk 30 gün ücretsiz. Devam etmek isterseniz tek şubeli işletmeler için aylık Profesyonel Planı inceleyin.</p>
        </section>

        <section className="container pricing-grid">
          <div className="pricing-card pricing-card-main">
            <span className="pricing-badge pricing-badge-primary"><Sparkles size={15} aria-hidden="true" /> Aylık abonelik</span>
            <h2>Profesyonel Plan</h2>
            <div className="pricing-amount pricing-amount-big"><b>3.500</b><span>TL + KDV / ay</span></div>
            <p className="pricing-diff">Meta reklamlarından gelen müşterilerin satışa dönüşümünü tek panelden takip edin.</p>
            <p className="pricing-desc">Reklamdan gelen talepleri, görüşmeleri, randevuları ve satış dönüşümünü tek panelden yönetin.</p>
            <ul className="pricing-list">
              {INCLUDED.map(item => (
                <li key={item}><Check size={16} /> {item}</li>
              ))}
            </ul>
            <Link to="/deneme" className="btn btn-primary big pricing-cta">30 Gün Ücretsiz Dene</Link>
            <p className="pricing-trial-note">Deneme sonunda ücretli plana geçip geçmeyeceğinize siz karar verirsiniz.</p>
            <p className="pricing-trust-line">Kredi kartı gerekmez • İstediğiniz zaman iptal edebilirsiniz</p>
          </div>
          <div className="pricing-card pricing-card-setup">
            <span className="pricing-badge">Tek seferlik hizmet</span>
            <h2>İşletme Başlangıç Paketi</h2>
            <div className="pricing-amount"><b>3.000</b><span>TL + KDV</span></div>
            <p className="pricing-desc">İşletmenize özel kurulum ve ekip eğitimi için ayrı paket.</p>
            <ul className="pricing-list pricing-list-setup">
              {SETUP_INCLUDED.map(item => <li key={item}><Check size={15} aria-hidden="true" /> {item}</li>)}
            </ul>
          </div>
        </section>

        <section className="container pricing-audience">
          <h4>Kimler için?</h4>
          <div className="pricing-audience-list">
            {AUDIENCE.map(a => <span key={a}><Check size={14} /> {a}</span>)}
          </div>
        </section>

        <section className="container pricing-note">
          <p>Birden fazla şubeniz mi var? Ek şube ve kullanıcı ihtiyaçlarınız için <a href="/iletisim">bizimle iletişime geçin</a>, size özel bir plan hazırlayalım.</p>
        </section>

        <section className="container pricing-faq">
          <h2>Sıkça sorulan sorular</h2>
          <div className="pricing-faq-grid">
            <div>
              <h3>30 günlük ücretsiz deneme nasıl başlar?</h3>
              <p><Link to="/deneme">Deneme formundan</Link> işletme hesabınızı oluşturun. Önceden demo planlamanız veya kredi kartı girmeniz gerekmez.</p>
            </div>
            <div>
              <h3>Başlangıç paketi neleri kapsar?</h3>
              <p>Denemeye başlangıç desteği dahildir. İşletmenize özel devreye alma, Meta kurulumu, WhatsApp şablonları ve ekip eğitimi ayrı başlangıç paketinin kapsamındadır.</p>
            </div>
            <div>
              <h3>Taahhüt var mı?</h3>
              <p>Hayır, aylık kullanım şeklindedir, istediğiniz zaman iptal edebilirsiniz.</p>
            </div>
            <div>
              <h3>Yıllık ödemede indirim var mı?</h3>
              <p>Evet, yıllık peşin ödemede 2 ay bedava kullanım sağlıyoruz. Detaylar için bizimle iletişime geçin.</p>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  )
}

