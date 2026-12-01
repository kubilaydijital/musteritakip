import { useRef, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { Mail, MapPin, Menu, MessageCircle, X } from 'lucide-react'
import Logo from './Logo.jsx'
import { EMAIL, LOCATION, navItems } from '../data/siteData.js'

const WHATSAPP_URL = 'https://wa.me/905336153445?text=Merhaba%2C%20M%C3%BC%C5%9Fteri%20Takip%20hakk%C4%B1nda%20bilgi%20almak%20istiyorum.'

export function Header() {
  const [open, setOpen] = useState(false)
  const menuButton = useRef(null)
  const desktopItems = navItems.filter(item => ['/', '/ozellikler', '/fiyatlar', '/referanslar'].includes(item.to))
  const navClass = ({ isActive }) => isActive ? 'nav-link active' : 'nav-link'
  return (
    <header className="site-header" onKeyDown={event => {
      if (event.key === 'Escape' && open) { setOpen(false); menuButton.current?.focus() }
    }}>
      <div className="container header-inner">
        <Logo />
        <nav className="desktop-nav" aria-label="Ana menü">
          {desktopItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} className={navClass}>{item.label}</NavLink>
          ))}
        </nav>
        <div className="header-actions desktop-actions">
          <Link className="site-login-link" to="/giris">Panele giriş</Link>
          <Link className="btn btn-primary" to="/deneme">Ücretsiz dene</Link>
        </div>
        <button ref={menuButton} type="button" className="menu-button" onClick={() => setOpen(value => !value)} aria-label={open ? 'Menüyü kapat' : 'Menüyü aç'} aria-expanded={open} aria-controls="site-mobile-menu">
          {open ? <X size={23} aria-hidden="true" /> : <Menu size={23} aria-hidden="true" />}
        </button>
      </div>
      <nav className="mobile-nav" id="site-mobile-menu" aria-label="Mobil ana menü" hidden={!open}>
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={() => setOpen(false)} className={navClass}>{item.label}</NavLink>
          ))}
          <Link className="btn btn-ghost" to="/giris" onClick={() => setOpen(false)}>Panele giriş</Link>
          <Link className="btn btn-primary" to="/deneme" onClick={() => setOpen(false)}>30 gün ücretsiz dene</Link>
      </nav>
    </header>
  )
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container site-footer-inner">
        <div className="site-footer-brand">
          <Logo small />
          <p>Görüşmelerinizi, randevularınızı ve satışlarınızı tek panelden takip edin.</p>
        </div>
        <nav className="site-footer-links" aria-label="Ürün">
          <h2>Ürün</h2>
          {navItems.filter(item => ['/ozellikler', '/fiyatlar', '/referanslar'].includes(item.to)).map(item => <Link key={item.to} to={item.to}>{item.label}</Link>)}
          <Link to="/deneme">Ücretsiz deneme</Link>
        </nav>
        <nav className="site-footer-links" aria-label="Müşteri Takip hakkında">
          <h2>Bilgi</h2>
          {navItems.filter(item => ['/hakkimizda', '/blog', '/iletisim'].includes(item.to)).map(item => <Link key={item.to} to={item.to}>{item.label}</Link>)}
          <Link to="/gizlilik-politikasi">Gizlilik politikası</Link>
          <Link to="/kullanim-sartlari">Kullanım şartları</Link>
        </nav>
        <div className="site-footer-links">
          <h2>Bize ulaşın</h2>
          <a href={`mailto:${EMAIL}`}><Mail size={16} aria-hidden="true" /> {EMAIL}</a>
          <span><MapPin size={16} aria-hidden="true" /> {LOCATION}</span>
          <a href={WHATSAPP_URL} target="_blank" rel="noreferrer"><MessageCircle size={16} aria-hidden="true" /> Canlı demo planla</a>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>© 2026 Müşteri Takip. Tüm hakları saklıdır.</span>
      </div>
    </footer>
  )
}

function FloatingWhatsApp() {
  return (
    <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" className="floating-whatsapp" aria-label="WhatsApp'tan yazın">
      <MessageCircle size={26} />
    </a>
  )
}

export default function Layout({ children }) {
  return <div className="public-site"><a href="#site-content" className="site-skip-link">İçeriğe geç</a><Header /><div id="site-content" tabIndex={-1}>{children}</div><Footer /><FloatingWhatsApp /></div>
}
