import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from '../context/AuthContext';
import Icon from '../components/Icon';

const HIGHLIGHTS = [
  { icon: 'shield', title: 'Role-based access', text: 'Directed straight to your caregiver, patient, or admin dashboard.' },
  { icon: 'bell', title: 'Real-time alerts', text: 'Receive instant fall notifications with status and location details.' },
  { icon: 'lock', title: 'Privacy first', text: 'Video stays on the device. Only measurements and events are stored.' },
];

export default function Login() {
  const { user, loading, authNotice, clearAuthNotice, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Already signed in: go straight to the dashboard for the saved role
  if (!loading && user) {
    return <Navigate to={ROLE_HOME[user.role] || '/'} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    clearAuthNotice();
    setSubmitting(true);

    try {
      const signedIn = await login(email.trim(), password);
      navigate(ROLE_HOME[signedIn.role] || '/', { replace: true });
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  };

  const bannerError = error || authNotice;

  return (
    <div className="auth">
      <div className="glass auth-shell">
        <aside className="auth-panel">
          <div>
            <div className="logo">SafeMotion <span>AI</span></div>
            <p className="auth-panel-kicker">Secure Sign In</p>
            <h2>Welcome back to safer monitoring.</h2>
            <p className="auth-panel-copy">
              Log in to review activity summaries, manage assigned care, and respond quickly when an alert is raised.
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
            <h1>Log in</h1>
            <p>Enter your email and password to continue to your dashboard.</p>
          </div>

          {location.state?.registered && (
            <p className="auth-banner success">Account created. You can log in now.</p>
          )}
          {location.state?.reset && (
            <p className="auth-banner success">Password updated. Log in with your new password.</p>
          )}

          <form onSubmit={handleSubmit}>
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <div className="auth-label-row">
                <label htmlFor="password">Password</label>
                <Link className="auth-forgot-inline" to="/forgot-password">
                  Forgot password?
                </Link>
              </div>
              <div className="auth-pw-wrap">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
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
            </div>

            {bannerError && <p className="auth-banner error">{bannerError}</p>}

            <button className="btn btn-primary btn-block" type="submit" disabled={submitting}>
              {submitting ? 'Logging in…' : 'Log in'}
            </button>
          </form>

          <p className="auth-switch">
            New to SafeMotion AI? <Link to="/register">Create an account</Link>
          </p>
        </div>
      </div>
    </div>
  );
}