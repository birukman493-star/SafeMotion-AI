import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import ThemeToggle from './ThemeToggle';
import Icon from './Icon';

const LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

export default function PublicLayout() {
  const [openPath, setOpenPath] = useState(null);
  const { pathname } = useLocation();
  const menuOpen = openPath === pathname;

  const toggleMenu = () => setOpenPath((cur) => (cur === pathname ? null : pathname));
  const closeMenu = () => setOpenPath(null);

  return (
    <>
      <header className={`site-nav ${menuOpen ? 'open' : ''}`}>
        <div className="site-nav-head">
          <div className="logo site-logo">SafeMotion <span>AI</span></div>

          <div className="site-mobile-bar">
            <ThemeToggle />
            <NavLink to="/login" className="btn btn-sm" onClick={closeMenu}>Login</NavLink>
            <button
              type="button"
              className="site-menu-btn"
              onClick={toggleMenu}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            >
              <Icon name={menuOpen ? 'x' : 'list'} size={20} />
            </button>
          </div>
        </div>

        <nav className="site-pill" aria-label="Primary">
          <div className="site-links">
            {LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                className={({ isActive }) => (isActive ? 'site-link on' : 'site-link')}
                onClick={closeMenu}
              >
                {link.label}
              </NavLink>
            ))}
          </div>
          <ThemeToggle />
        </nav>

        <div className="site-actions">
          <NavLink to="/login" className="btn btn-sm" onClick={closeMenu}>
            Login
          </NavLink>
          <NavLink
            to="/register"
            className="btn btn-sm btn-primary"
            onClick={closeMenu}
          >
            Registration
          </NavLink>
        </div>
      </header>

      <Outlet />
    </>
  );
}