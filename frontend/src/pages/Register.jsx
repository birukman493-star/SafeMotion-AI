import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import * as api from '../services/api';
import Icon from '../components/Icon';
import { useAuth, ROLE_HOME } from '../context/AuthContext';

const ROLE_OPTIONS = [
  { value: 'patient', label: 'Patient', desc: 'Personal monitoring & quick help requests' },
  { value: 'caregiver', label: 'Caregiver', desc: 'Receive alerts & track assigned patients' },
];

const HIGHLIGHTS = [
  { icon: 'activity', title: 'Personal baseline', text: 'Learns normal movement patterns to reduce false alarms.' },
  { icon: 'lock', title: 'On-device privacy', text: 'Webcam video is analysed locally and never saved.' },
  { icon: 'heart', title: 'Built for care', text: 'Designed for families, older adults, and care centres.' },
];

const EMPTY = {
  fullName: '',
  email: '',
  password: '',
  confirmPassword: '',
  role: 'patient',
};

function passwordStrength(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  const labels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
  return { score: Math.max(1, score), label: labels[Math.max(1, score)] };
}

export default function Register() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState(EMPTY);
  const [showPassword, setShowPassword] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const strength = passwordStrength(form.password);

  useEffect(() => {
    let active = true;
    api.getRegistrationStatus()
      .then((res) => {
        if (active && typeof res?.public_registration === 'boolean') {
          setRegistrationOpen(res.public_registration);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Already signed in: go straight to the dashboard for the saved role
  if (!loading && user) {
    return <Navigate to={ROLE_HOME[user.role] || '/'} replace />;
  }

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const fullName = form.fullName.trim();
    const email = form.email.trim();

    if (fullName.length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (new TextEncoder().encode(form.password).length > 72) {
      setError('Password must be 72 bytes or fewer.');
      return;
    }
    if (form.password !== form.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);

    try {
      // 1. Create the account in the database with the chosen role
      await api.register({
        full_name: fullName,
        email,
        password: form.password,
        role: form.role,
      });

      // 2. Sign in with the new account, so the role comes from the database
      try {
        const signedIn = await login(email, form.password);
        navigate(ROLE_HOME[signedIn.role] || '/', { replace: true });
      } catch {
        navigate('/login', { replace: true, state: { registered: true } });
      }
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <div className="glass auth-shell wide">
        <aside className="auth-panel">
          <div>
            <div className="logo">SafeMotion <span>AI</span></div>
            <p className="auth-panel-kicker">Get Started</p>
            <h2>Set up intelligent fall protection.</h2>
            <p className="auth-panel-copy">
              Create your account as a patient or caregiver to start private, real-time monitoring in minutes.
            </p>
          </div>

          <ul className="auth-points">
            {HIGHLIGHTS.map((item) => (
              <li key={item.title}>
                <span className="auth-point-ico">
                  <Icon name={item.icon} size={18} />
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <span>{item.text}</span>
                </div>
              </li>
            ))}
          </ul>
        </aside>

        <div className="auth-form-pane">
          <div className="auth-head">
            <h1>Create account</h1>
            <p>Fill in your details and choose your role to get started.</p>
          </div>

          {!registrationOpen && (
            <p className="auth-banner error">
              Public registration is currently turned off. Ask an administrator to create your account, or log in if you already have one.
            </p>
          )}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="fullName">Full name</label>
              <input
                id="fullName"
                placeholder="Jane Doe"
                autoComplete="name"
                autoCapitalize="words"
                value={form.fullName}
                onChange={update('fullName')}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="you@example.com"
                autoComplete="email"
                value={form.email}
                onChange={update('email')}
                required
              />
            </div>

            <div className="field-row">
              <div className="field">
                <label htmlFor="password">Password</label>
                <div className="auth-pw-wrap">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Min. 8 characters"
                    autoComplete="new-password"
                    value={form.password}
                    onChange={update('password')}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {form.password && (
                  <div className="auth-pw-meter" aria-live="polite">
                    <div className="auth-pw-bars">
                      {[1, 2, 3, 4].map((n) => (
                        <span
                          key={n}
                          className={n <= strength.score ? `on s${strength.score}` : ''}
                        />
                      ))}
                    </div>
                    <span className="auth-pw-label">{strength.label}</span>
                  </div>
                )}
              </div>
              <div className="field">
                <label htmlFor="confirmPassword">Confirm password</label>
                <input
                  id="confirmPassword"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                  value={form.confirmPassword}
                  onChange={update('confirmPassword')}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label>Account role</label>
              <div className="auth-role-grid" role="radiogroup" aria-label="Account role">
                {ROLE_OPTIONS.map((r) => (
                  <label
                    key={r.value}
                    className={`auth-role-card${form.role === r.value ? ' active' : ''}`}
                  >
                    <input
                      type="radio"
                      name="role"
                      value={r.value}
                      checked={form.role === r.value}
                      onChange={update('role')}
                    />
                    <span>
                      <strong>{r.label}</strong>
                      <span>{r.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {error && <p className="auth-banner error">{error}</p>}

            <button
              className="btn btn-primary btn-block"
              type="submit"
              disabled={submitting || !registrationOpen}
            >
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>

          <p className="auth-switch">
            Already registered? <Link to="/login">Log in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}