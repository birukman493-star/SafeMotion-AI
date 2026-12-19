import { useState } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../services/api';
import Icon from '../components/Icon';
import PoseTelemetryStage from '../components/PoseTelemetryStage';
import fallDetectionHero from '../assets/fall-detection-hero.jpg';
import '../styles/public.css';

// Links and contact details can be set in frontend/.env (see notes)
const SOCIAL = {
  github: import.meta.env.VITE_GITHUB_URL || 'https://github.com',
  telegram: import.meta.env.VITE_TELEGRAM_URL || 'https://t.me',
  instagram: import.meta.env.VITE_INSTAGRAM_URL || 'https://instagram.com',
  twitter: import.meta.env.VITE_X_URL || 'https://x.com',
};
const CONTACT_EMAIL = import.meta.env.VITE_CONTACT_EMAIL || 'hello@safemotion.ai';

const FEATURES = [
  { icon: 'alert', tile: 'rose', title: 'Fall detection', text: 'Flags sudden drops and confirms a lying position before alerting.' },
  { icon: 'activity', tile: 'blue', title: 'Personal baseline', text: "Compares each person's movement against their own normal pattern." },
  { icon: 'bell', tile: 'amber', title: 'Caregiver alerts', text: 'Real-time alerts with time, place, and location, repeating until acknowledged.' },
  { icon: 'lock', tile: 'mint', title: 'Privacy first', text: 'Video is processed on the device. Only measurements and events are stored.' },
];

const STEPS = [
  { icon: 'camera', title: 'Observe', text: 'A webcam captures pose landmarks.' },
  { icon: 'activity', title: 'Analyse', text: 'Joint angles and trunk posture are measured.' },
  { icon: 'shield', title: 'Confirm', text: 'A fall is confirmed only after sustained lying.' },
  { icon: 'bell', title: 'Alert', text: 'Caregivers are notified immediately.' },
];

const DETAILS = [
  { icon: 'info', tile: 'blue', title: 'What SafeMotion AI does', text: "It watches posture and movement, learns each person's usual pattern, records time spent walking, sitting, resting, or sleeping, and raises an alarm when a fall is confirmed." },
  { icon: 'lock', tile: 'mint', title: 'Privacy by design', text: 'Video stays on the monitoring computer and is not saved. The live view is shown only to the person being monitored.' },
  { icon: 'heart', tile: 'lavender', title: 'Designed for care', text: 'Built for homes and care centres, with caregiver assignment, place labels, location on request, and a way to ask for help.' },
];

const ACTIVITIES = [
  { pose: 'Standing', title: 'Standing', text: 'Upright posture, measured from the hips, knees, and trunk.' },
  { pose: 'Walking', title: 'Walking', text: 'Steps and leg movement are tracked, including direction.' },
  { pose: 'Stationary', title: 'Stationary', text: 'Standing still, with no movement across recent frames.' },
  { pose: 'Sitting', title: 'Sitting', text: 'Hips and knees bent with an upright trunk. Long sitting is recorded as Resting.' },
  { pose: 'Sleeping', title: 'Lying and sleeping', text: 'Lying still for a long time is recorded as Lying, then Sleeping.' },
  { pose: 'Falling', title: 'Falling', text: 'A sudden drop with a horizontal body, confirmed after sustained lying.' },
];

const FALL_STEPS = [
  { icon: 'camera', title: 'Camera sees the person', text: "Each frame is analysed on the device to find the person's body." },
  { icon: 'activity', title: 'Body landmarks are found', text: 'Shoulders, hips, knees, and ankles are located to measure the body.' },
  { icon: 'chart', title: 'Angle and drop are measured', text: 'The body angle and the drop of the hips are compared with the usual upright position.' },
  { icon: 'alert', title: 'Possible fall, then confirmed', text: 'A fast drop starts a check. The fall is confirmed only if the person stays low.' },
  { icon: 'bell', title: 'Caregiver is alerted', text: 'The alarm rings on the dashboards until a caregiver acknowledges the fall.' },
];

const VALUES = [
  { icon: 'heart', tile: 'lavender', title: 'Dignity', text: 'Every person deserves independence and respect, with help available when it is needed.' },
  { icon: 'lock', tile: 'mint', title: 'Privacy', text: 'Video never leaves the device, and only the minimum needed is stored.' },
  { icon: 'shield', tile: 'blue', title: 'Reliability', text: 'Alerts stay on screen until someone responds, so nothing is missed.' },
];

const ROLE_CHOICES = ['Caregiver', 'Patient', 'Care centre', 'Other'];
const EMPTY_CONTACT = { first_name: '', last_name: '', email: '', sender_role: 'Caregiver', message: '' };

// Figures are drawn in a 120 x 120 box
const FIGURES = {
  Standing: (
    <>
      <circle cx="60" cy="20" r="9" className="af-head" />
      <line x1="60" y1="30" x2="60" y2="66" />
      <polyline points="60,38 46,58" />
      <polyline points="60,38 74,58" />
      <polyline points="60,66 50,104" />
      <polyline points="60,66 70,104" />
    </>
  ),
  Walking: (
    <>
      <circle cx="60" cy="20" r="9" className="af-head" />
      <line x1="60" y1="30" x2="60" y2="66" />
      <polyline points="60,38 76,56" />
      <polyline points="60,38 44,50" />
      <polyline points="60,66 74,96 78,110" />
      <polyline points="60,66 46,96 40,108" />
    </>
  ),
  Stationary: (
    <>
      <circle cx="60" cy="20" r="9" className="af-head" />
      <line x1="60" y1="30" x2="60" y2="66" />
      <polyline points="60,38 52,64" />
      <polyline points="60,38 68,64" />
      <polyline points="60,66 56,104" />
      <polyline points="60,66 64,104" />
      <line x1="34" y1="112" x2="86" y2="112" className="af-ground" />
    </>
  ),
  Sitting: (
    <>
      <circle cx="60" cy="20" r="9" className="af-head" />
      <line x1="60" y1="30" x2="60" y2="64" />
      <polyline points="60,40 72,60" />
      <polyline points="60,64 86,64 86,100" />
      <line x1="44" y1="36" x2="44" y2="68" className="af-chair" />
      <line x1="40" y1="68" x2="66" y2="68" className="af-chair" />
    </>
  ),
  Sleeping: (
    <>
      <rect x="14" y="80" width="92" height="10" rx="5" className="af-bed" />
      <circle cx="26" cy="62" r="9" className="af-head" />
      <line x1="36" y1="68" x2="90" y2="72" />
      <polyline points="90,72 108,76" />
      <polyline points="44,70 52,56" />
      <text x="84" y="34" className="af-z">z</text>
      <text x="97" y="22" className="af-z">Z</text>
    </>
  ),
  Falling: (
    <>
      <circle cx="82" cy="28" r="9" className="af-head" />
      <line x1="76" y1="38" x2="48" y2="80" />
      <polyline points="72,44 90,60" />
      <polyline points="72,44 56,34" />
      <polyline points="48,80 32,98" />
      <polyline points="48,80 40,108" />
      <line x1="26" y1="114" x2="98" y2="114" className="af-ground" />
      <circle cx="106" cy="14" r="8" className="af-alert" />
      <text x="106" y="18" className="af-bang">!</text>
    </>
  ),
};

function ActivityFigure({ pose }) {
  return (
    <svg
      className={`af ${pose === 'Falling' ? 'af-red' : ''}`}
      viewBox="0 0 120 120"
      role="img"
      aria-label={pose}
    >
      {FIGURES[pose]}
    </svg>
  );
}

function FallHero() {
  return (
    <div className="fh">
      <img
        src={fallDetectionHero}
        alt="AI Elderly-Sitter System Fall Detection"
        className="fh-img"
      />
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="sf-footer">
      <div>
        <div className="sf-brand">SafeMotion <span>AI</span></div>
        <p>Smart monitoring, safer living.</p>
      </div>

      <nav className="sf-links">
        <Link to="/">Home</Link>
        <Link to="/about">About</Link>
        <Link to="/contact">Contact</Link>
        <Link to="/login">Login</Link>
      </nav>

      <div className="sf-social">
        <a href={SOCIAL.github} target="_blank" rel="noreferrer" aria-label="GitHub">
          <Icon name="github" size={18} />
        </a>
        <a href={SOCIAL.telegram} target="_blank" rel="noreferrer" aria-label="Telegram">
          <Icon name="telegram" size={18} />
        </a>
        <a href={SOCIAL.instagram} target="_blank" rel="noreferrer" aria-label="Instagram">
          <Icon name="instagram" size={18} />
        </a>
        <a href={SOCIAL.twitter} target="_blank" rel="noreferrer" aria-label="Twitter / X">
          <Icon name="twitter" size={18} />
        </a>
      </div>

      <p className="sf-copy">
        © {new Date().getFullYear()} SafeMotion AI. All rights reserved.
      </p>
    </footer>
  );
}

function ContactForm() {
  const [form, setForm] = useState(EMPTY_CONTACT);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState({ type: '', text: '' });

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setResult({ type: '', text: '' });
    try {
      const reply = await api.sendContact(form);
      setResult({ type: 'ok', text: reply.message });
      setForm(EMPTY_CONTACT);
    } catch (err) {
      setResult({ type: 'err', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="glass pv-form" onSubmit={submit}>
      <div className="field-row">
        <div className="field">
          <label htmlFor="ct-first">First name</label>
          <input id="ct-first" value={form.first_name} onChange={update('first_name')} required />
        </div>
        <div className="field">
          <label htmlFor="ct-last">Last name</label>
          <input id="ct-last" value={form.last_name} onChange={update('last_name')} />
        </div>
      </div>

      <div className="field">
        <label htmlFor="ct-email">Email</label>
        <input id="ct-email" type="email" value={form.email} onChange={update('email')} required />
      </div>

      <div className="field">
        <label htmlFor="ct-role">I am a</label>
        <select id="ct-role" value={form.sender_role} onChange={update('sender_role')}>
          {ROLE_CHOICES.map((role) => (
            <option key={role} value={role}>{role}</option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="ct-message">Message</label>
        <textarea
          id="ct-message"
          rows={5}
          value={form.message}
          onChange={update('message')}
          required
        />
      </div>

      {result.text && (
        <p className={result.type === 'ok' ? 'form-success' : 'form-error'}>{result.text}</p>
      )}

      <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send message'}
      </button>
    </form>
  );
}

export function Home() {
  return (
    <section className="pv">
      <div className="pv-hero">
        <div>
          <span className="pv-pill">
            <span className="pv-dot" /> Real-time AI monitoring
          </span>
          <h1 className="pv-h1">
            Fall detection that keeps <span className="pv-grad">your loved ones safe</span>.
          </h1>
          <p className="pv-lead">
            SafeMotion AI watches movement with an ordinary webcam, alerts caregivers the moment a fall
            is confirmed, and keeps video on the device.
          </p>
          <div className="pv-cta">
            <Link to="/register" className="btn btn-primary">Get started</Link>
            <Link to="/about" className="btn">Learn more</Link>
          </div>
        </div>

        <FallHero />
      </div>

      <div className="pv-section pv-split">
        <div>
          <p className="pv-eyebrow">How it works</p>
          <h2 className="pv-h2">Understanding movement, not just motion</h2>
          <p className="pv-text">
            The system finds the body in each camera frame, measures posture and movement against the
            person's own usual pattern, and separates a real fall from sitting down or bending over.
          </p>
          <ul className="pv-checks">
            <li><Icon name="check" size={18} /> Webcam captures movement</li>
            <li><Icon name="check" size={18} /> AI analyses body pose</li>
            <li><Icon name="check" size={18} /> Fall alert is sent to caregivers</li>
          </ul>
        </div>
        <PoseTelemetryStage />
      </div>

      <div className="pv-section">
        <p className="pv-eyebrow pv-center">Key features</p>
        <h2 className="pv-h2 pv-center">Built for homes and care centres</h2>
        <div className="pv-grid4">
          {FEATURES.map((f) => (
            <div className="pv-card" key={f.title}>
              <div className={`pv-tile ${f.tile}`}>
                <Icon name={f.icon} size={22} />
              </div>
              <h3 className="pv-h3">{f.title}</h3>
              <p className="pv-text">{f.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="pv-section">
        <p className="pv-eyebrow pv-center">How it works, step by step</p>
        <h2 className="pv-h2 pv-center">From camera to caregiver</h2>
        <div className="pv-grid4">
          {STEPS.map((s) => (
            <div className="pv-card" key={s.title}>
              <div className="pv-tile blue">
                <Icon name={s.icon} size={22} />
              </div>
              <h3 className="pv-h3">{s.title}</h3>
              <p className="pv-text">{s.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="pv-section pv-grid3">
        {DETAILS.map((d) => (
          <div className="pv-card" key={d.title}>
            <div className={`pv-tile ${d.tile}`}>
              <Icon name={d.icon} size={22} />
            </div>
            <h3 className="pv-h3">{d.title}</h3>
            <p className="pv-text">{d.text}</p>
          </div>
        ))}
      </div>

      <div className="pv-band">
        <div>
          <h2 className="pv-h2">Why choose SafeMotion AI?</h2>
          <p className="pv-text">
            Caregivers respond faster, families get peace of mind, and people keep their independence.
          </p>
        </div>
        <Link to="/about" className="btn btn-primary">Explore more</Link>
      </div>

      <SiteFooter />
    </section>
  );
}

export function About() {
  return (
    <section className="pv">
      <div className="pv-section">
        <p className="pv-eyebrow">About SafeMotion AI</p>
        <h1 className="pv-h1">
          Technology with a <span className="pv-grad">human purpose</span>.
        </h1>
        <p className="pv-lead">
          A fall can happen in seconds, but being unnoticed can cost precious time. SafeMotion AI uses
          an ordinary webcam and pose estimation to notice when someone falls, and to alert the people
          who can help. It is built for homes and care centres, and it is designed to keep video private.
        </p>
      </div>

      <div className="pv-section pv-grid2">
        <div className="pv-card">
          <div className="pv-tile blue"><Icon name="mission" size={22} /></div>
          <h3 className="pv-h3">Mission</h3>
          <p className="pv-text">
            Make intelligent movement monitoring affordable, understandable, and privacy-preserving for
            older adults, people with Parkinson's disease, and anyone at risk of falling.
          </p>
        </div>
        <div className="pv-card">
          <div className="pv-tile mint"><Icon name="eye" size={22} /></div>
          <h3 className="pv-h3">Vision</h3>
          <p className="pv-text">
            A world where families know when a loved one needs help, even when nobody is in the same
            room, and where that knowledge never comes at the cost of privacy.
          </p>
        </div>
      </div>

      <div className="pv-section">
        <p className="pv-eyebrow pv-center">What the system recognises</p>
        <h2 className="pv-h2 pv-center">Six movement states</h2>
        <div className="pv-grid3">
          {ACTIVITIES.map((a) => (
            <div className="pv-card pv-activity" key={a.pose}>
              <ActivityFigure pose={a.pose} />
              <h3 className="pv-h3">{a.title}</h3>
              <p className="pv-text">{a.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="pv-section">
        <p className="pv-eyebrow pv-center">Fall detection step by step</p>
        <h2 className="pv-h2 pv-center">How a fall is found and reported</h2>
        <div className="pv-steps">
          {FALL_STEPS.map((step, index) => (
            <div className="pv-step" key={step.title}>
              <div className="pv-tile blue">
                <Icon name={step.icon} size={22} />
              </div>
              <div>
                <p className="pv-step-num">STEP {index + 1}</p>
                <h3 className="pv-h3">{step.title}</h3>
                <p className="pv-text">{step.text}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="pv-section pv-grid3">
        {VALUES.map((v) => (
          <div className="pv-card" key={v.title}>
            <div className={`pv-tile ${v.tile}`}>
              <Icon name={v.icon} size={22} />
            </div>
            <h3 className="pv-h3">{v.title}</h3>
            <p className="pv-text">{v.text}</p>
          </div>
        ))}
      </div>

      <div className="pv-section">
        <p className="pv-eyebrow pv-center">Contact</p>
        <h2 className="pv-h2 pv-center">Talk to the SafeMotion AI team</h2>
        <div className="pv-split-contact">
          <div>
            <div className="pv-card pv-info-card">
              <div className="pv-tile blue"><Icon name="mail" size={22} /></div>
              <div>
                <h3 className="pv-h3">Email</h3>
                <p className="pv-text">{CONTACT_EMAIL}</p>
              </div>
            </div>
            <div className="pv-card pv-info-card">
              <div className="pv-tile mint"><Icon name="clock" size={22} /></div>
              <div>
                <h3 className="pv-h3">Support hours</h3>
                <p className="pv-text">Monday to Friday, 9:00 to 17:00</p>
              </div>
            </div>
          </div>
          <ContactForm />
        </div>
      </div>

      <SiteFooter />
    </section>
  );
}

export function Contact() {
  return (
    <section className="pv">
      <div className="pv-section">
        <p className="pv-eyebrow">Contact</p>
        <h1 className="pv-h1">
          Let's talk about <span className="pv-grad">safer homes</span>.
        </h1>
        <p className="pv-lead">
          Caregivers, care centres, researchers, and families are welcome. Send a message and the team
          will get back to you.
        </p>
      </div>

      <div className="pv-section pv-split-contact">
        <div>
          <div className="pv-card pv-info-card">
            <div className="pv-tile blue"><Icon name="mail" size={22} /></div>
            <div>
              <h3 className="pv-h3">Email</h3>
              <p className="pv-text">{CONTACT_EMAIL}</p>
            </div>
          </div>
          <div className="pv-card pv-info-card">
            <div className="pv-tile mint"><Icon name="clock" size={22} /></div>
            <div>
              <h3 className="pv-h3">Support hours</h3>
              <p className="pv-text">Monday to Friday, 9:00 to 17:00</p>
            </div>
          </div>
          <div className="pv-card pv-info-card">
            <div className="pv-tile lavender"><Icon name="globe" size={22} /></div>
            <div>
              <h3 className="pv-h3">Follow us</h3>
              <p className="pv-text">Use the social links in the footer below.</p>
            </div>
          </div>
        </div>

        <ContactForm />
      </div>

      <SiteFooter />
    </section>
  );
}