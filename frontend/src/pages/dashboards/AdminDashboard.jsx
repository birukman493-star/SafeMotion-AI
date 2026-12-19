import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import * as api from '../../services/api';
import ThemeToggle from '../../components/ThemeToggle';
import Icon from '../../components/Icon';
import '../../styles/admin.css';

const REFRESH_MS = 8000;
const ROLES = ['patient', 'caregiver', 'admin'];
const STATES = ['Walking', 'Standing', 'Sitting', 'Resting', 'Lying', 'Sleeping'];
const STATE_COLOR = {
  Walking: '#0ea5e9',
  Standing: '#7dd3fc',
  Sitting: '#22c55e',
  Resting: '#86efac',
  Lying: '#a78bfa',
  Sleeping: '#6d28d9',
};
const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: 'dashboard' },
  { id: 'users', label: 'Users', icon: 'users' },
  { id: 'activity', label: 'Activity', icon: 'activity' },
  { id: 'falls', label: 'Fall alerts', icon: 'alert' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'profile', label: 'Profile', icon: 'profile' },
];

// The database stores times in UTC without a timezone marker
function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value.replace(' ', 'T') + 'Z');
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function minutesText(value) {
  const number = Number(value || 0);
  return number >= 10 ? number.toFixed(0) : number.toFixed(1);
}

function initials(name) {
  return (name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function downloadCsv(filename, headers, rows) {
  const escapeCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function StatCard({ icon, tone, label, value, note }) {
  return (
    <section className="glass adm-stat-card">
      <div className={`adm-tile ${tone}`}>
        <Icon name={icon} size={22} />
      </div>
      <div>
        <span className="muted ad-small">{label}</span>
        <div className="adm-stat-value">{value}</div>
        <small className="muted">{note}</small>
      </div>
    </section>
  );
}

function FallTable({ rows, emptyText = 'No fall alerts recorded yet.' }) {
  if (rows.length === 0) {
    return (
      <div className="adm-empty-box">
        <Icon name="shield" size={22} />
        <p>{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="ad-table-wrap">
      <table className="ad-table">
        <thead>
          <tr>
            <th>Patient</th>
            <th>Event type</th>
            <th>Detected</th>
            <th>Place</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((fall) => (
            <tr key={fall.id}>
              <td>
                <div className="adm-user-cell">
                  <span className="adm-row-avatar">{initials(fall.patient_name)}</span>
                  <b>{fall.patient_name}</b>
                </div>
              </td>
              <td><span className="ad-role">{fall.fall_type}</span></td>
              <td className="muted ad-small">{formatTime(fall.detected_at)}</td>
              <td>{fall.place_label || <span className="muted">—</span>}</td>
              <td>
                <span className={`adm-badge ${fall.acknowledged_at ? 'ok' : 'alert'}`}>
                  <span className="adm-status-dot" />
                  {fall.acknowledged_at ? 'Acknowledged' : 'Open'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UserModal({ mode, target, busy, onClose, onSave }) {
  const [form, setForm] = useState({
    full_name: target?.full_name || '',
    email: target?.email || '',
    role: target?.role || 'patient',
    is_active: target ? Boolean(target.is_active) : true,
    password: '',
  });

  const update = (key) => (e) =>
    setForm((current) => ({
      ...current,
      [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
    }));

  const submit = (e) => {
    e.preventDefault();
    onSave(form);
  };

  return (
    <div className="adm-backdrop" onClick={onClose}>
      <form className="adm-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="adm-modal-head">
          <h3>{mode === 'create' ? 'New user' : 'Edit user'}</h3>
          <button type="button" className="adm-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="adm-form-grid">
          <div className="field">
            <label htmlFor="um-name">Full name</label>
            <input id="um-name" value={form.full_name} onChange={update('full_name')} required />
          </div>
          <div className="field">
            <label htmlFor="um-email">Email</label>
            <input id="um-email" type="email" value={form.email} onChange={update('email')} required />
          </div>
          <div className="field">
            <label htmlFor="um-role">Role</label>
            <select id="um-role" value={form.role} onChange={update('role')}>
              {ROLES.map((role) => (
                <option key={role} value={role}>{role}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="um-password">
              {mode === 'create' ? 'Password' : 'New password (optional)'}
            </label>
            <input
              id="um-password"
              type="password"
              minLength={mode === 'create' ? 8 : undefined}
              placeholder={mode === 'create' ? 'Min. 8 characters' : 'Leave blank to keep'}
              value={form.password}
              onChange={update('password')}
              required={mode === 'create'}
            />
          </div>
        </div>

        {mode === 'edit' && (
          <label className="adm-check">
            <input type="checkbox" checked={form.is_active} onChange={update('is_active')} />
            Account is active
          </label>
        )}

        <div className="adm-modal-actions">
          <button type="button" className="btn btn-sm" onClick={onClose}>Cancel</button>
          <button className="btn btn-sm btn-primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}

function ViewModal({ detail, onClose }) {
  const u = detail.user;
  const linkedTitle =
    u.role === 'patient' ? 'Caregivers' : u.role === 'caregiver' ? 'Patients' : 'Linked users';

  return (
    <div className="adm-backdrop" onClick={onClose}>
      <div className="adm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="adm-modal-head">
          <h3>{u.full_name}</h3>
          <button className="adm-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="adm-kv">
          <div><span>Email</span><b>{u.email}</b></div>
          <div><span>Role</span><b>{u.role}</b></div>
          <div><span>Status</span><b>{u.is_active ? 'Active' : 'Deactivated'}</b></div>
          <div><span>Created</span><b>{formatTime(u.created_at)}</b></div>
        </div>

        <h4 className="adm-sub">{linkedTitle}</h4>
        {detail.linked.length === 0 ? (
          <p className="adm-empty">Nothing linked yet.</p>
        ) : (
          <ul className="adm-list">
            {detail.linked.map((item) => (
              <li key={item.id}>
                {item.full_name} <span className="muted">{item.email}</span>
              </li>
            ))}
          </ul>
        )}

        {u.role === 'patient' && (
          <>
            <h4 className="adm-sub">Recent falls</h4>
            {detail.recent_falls.length === 0 ? (
              <p className="adm-empty">No falls recorded.</p>
            ) : (
              <ul className="adm-list">
                {detail.recent_falls.map((fall) => (
                  <li key={fall.id}>
                    {formatTime(fall.detected_at)} · {fall.fall_type}
                    {fall.place_label ? ` · ${fall.place_label}` : ''} ·{' '}
                    {fall.acknowledged_at ? 'Acknowledged' : 'Open'}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const { user, logout, updateUser } = useAuth();
  const navigate = useNavigate();

  const [section, setSection] = useState('overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [overview, setOverview] = useState(null);
  const [users, setUsers] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [settings, setSettings] = useState({ public_registration: true });
  const [patientActivity, setPatientActivity] = useState([]);
  const [falls, setFalls] = useState([]);
  const [liveStatus, setLiveStatus] = useState({});
  const [activityDays, setActivityDays] = useState(7);
  const [activityRows, setActivityRows] = useState([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [fallSearch, setFallSearch] = useState('');
  const [fallFilter, setFallFilter] = useState('all');
  const [showPw, setShowPw] = useState(false);
  const [modal, setModal] = useState(null);
  const [assignForm, setAssignForm] = useState({ caregiver_id: '', patient_id: '' });
  const [pwForm, setPwForm] = useState({ password: '', confirm: '' });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [ov, list, asg, cfg, pact, fl] = await Promise.all([
        api.getAdminOverview(),
        api.getAdminUsers(),
        api.getAssignments(),
        api.getAdminSettings(),
        api.getAdminPatientActivity(activityDays),
        api.getAdminFalls(30),
      ]);

      setOverview(ov);
      setUsers(list);
      setAssignments(asg);
      setSettings(cfg);
      setPatientActivity(pact);
      setFalls(fl);

      // Live status only for patients who are being monitored right now
      const monitored = list.filter((u) => u.role === 'patient' && u.monitoring);
      const statuses = await Promise.all(
        monitored.map((u) => api.getMonitorStatus(u.id).catch(() => null))
      );
      setLiveStatus(Object.fromEntries(monitored.map((u, i) => [u.id, statuses[i]])));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [activityDays]);

  const loadActivity = useCallback(async () => {
    try {
      setActivityRows(await api.getAdminActivity(activityDays));
    } catch (err) {
      setError(err.message);
    }
  }, [activityDays]);

  useEffect(() => {
    loadAll();
    loadActivity();
    const timer = setInterval(() => {
      loadAll();
      loadActivity();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadAll, loadActivity]);

  // Activity grouped by day, with minutes per state
  const activityByDay = useMemo(() => {
    const byDate = {};
    activityRows.forEach((row) => {
      byDate[row.date] = byDate[row.date] || {};
      byDate[row.date][row.state] = (byDate[row.date][row.state] || 0) + row.minutes;
    });
    return Object.keys(byDate)
      .sort()
      .map((date) => ({
        date,
        states: byDate[date],
        total: Object.values(byDate[date]).reduce((sum, value) => sum + value, 0),
      }));
  }, [activityRows]);

  const maxDayMinutes = Math.max(1, ...activityByDay.map((day) => day.total));
  const stateTotals = useMemo(() => {
    const totals = Object.fromEntries(STATES.map((s) => [s, 0]));
    activityRows.forEach((row) => {
      if (totals[row.state] !== undefined) totals[row.state] += Number(row.minutes || 0);
    });
    return totals;
  }, [activityRows]);
  const totalActivityMinutes = Object.values(stateTotals).reduce((sum, v) => sum + v, 0);
  const maxStateMinutes = Math.max(1, ...Object.values(stateTotals));
  const activityFallsTotal = patientActivity.reduce((sum, p) => sum + Number(p.falls || 0), 0);
  const dailyFalls = overview?.daily_falls ?? [];
  const maxFalls = Math.max(1, ...dailyFalls.map((day) => day.count));
  const roleCount = overview?.users_by_role || {};
  const monitoredPatients = users.filter((u) => u.role === 'patient' && u.monitoring);
  const caregiverOptions = users.filter((u) => u.role === 'caregiver' && u.is_active);
  const patientOptions = users.filter((u) => u.role === 'patient' && u.is_active);
  const openFallsCount = falls.filter((f) => !f.acknowledged_at).length;
  const acknowledgedFallsCount = falls.length - openFallsCount;
  const visibleFalls = falls.filter((f) => {
    const matchesStatus =
      fallFilter === 'all' ||
      (fallFilter === 'open' ? !f.acknowledged_at : Boolean(f.acknowledged_at));
    const text = `${f.patient_name} ${f.fall_type} ${f.place_label || ''}`.toLowerCase();
    return matchesStatus && text.includes(fallSearch.trim().toLowerCase());
  });

  const visibleUsers = users.filter((u) => {
    const matchesRole = roleFilter === 'all' || u.role === roleFilter;
    const text = `${u.full_name} ${u.email}`.toLowerCase();
    return matchesRole && text.includes(search.trim().toLowerCase());
  });

  // Runs one change, shows the result, and refreshes the data. Returns true on success.
  const run = async (action, successText) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(successText);
      await loadAll();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const toggleRegistration = () =>
    run(async () => {
      setSettings(await api.saveAdminSettings(!settings.public_registration));
    }, 'Registration setting saved.');

  const toggleActive = (target) =>
    run(
      () => api.updateAdminUser(target.id, { is_active: !target.is_active }),
      target.is_active ? 'User deactivated.' : 'User activated.'
    );

  const removeUser = (target) => {
    if (!window.confirm(`Delete ${target.full_name}? This cannot be undone.`)) return;
    run(() => api.deleteAdminUser(target.id), 'User deleted.');
  };

  const openView = async (target) => {
    try {
      setModal({ mode: 'view', detail: await api.getAdminUser(target.id) });
    } catch (err) {
      setError(err.message);
    }
  };

  const saveUser = async (form) => {
    let ok;
    if (modal.mode === 'create') {
      ok = await run(
        () =>
          api.createAdminUser({
            full_name: form.full_name,
            email: form.email,
            password: form.password,
            role: form.role,
          }),
        'User created.'
      );
    } else {
      const payload = {
        full_name: form.full_name,
        email: form.email,
        role: form.role,
        is_active: form.is_active,
      };
      if (form.password) payload.password = form.password;
      ok = await run(async () => {
        const saved = await api.updateAdminUser(modal.user.id, payload);
        if (modal.user.id === user.id) {
          updateUser({ full_name: saved.full_name, email: saved.email });
        }
      }, 'User updated.');
    }
    if (ok) setModal(null);
  };

  const assign = (e) => {
    e.preventDefault();
    if (!assignForm.caregiver_id || !assignForm.patient_id) {
      setError('Choose a caregiver and a patient.');
      return;
    }
    run(async () => {
      await api.createAssignment(Number(assignForm.caregiver_id), Number(assignForm.patient_id));
      setAssignForm({ caregiver_id: '', patient_id: '' });
    }, 'Caregiver assigned.');
  };

  const changeOwnPassword = (e) => {
    e.preventDefault();
    if (pwForm.password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (pwForm.password !== pwForm.confirm) {
      setError('Passwords do not match.');
      return;
    }
    run(async () => {
      await api.updateAdminUser(user.id, { password: pwForm.password });
      setPwForm({ password: '', confirm: '' });
    }, 'Password updated.');
  };

  const exportUsersCsv = () => {
    downloadCsv(
      'safemotion-users.csv',
      ['Name', 'Email', 'Role', 'Active', 'Monitoring'],
      visibleUsers.map((u) => [
        u.full_name,
        u.email,
        u.role,
        u.is_active ? 'Yes' : 'No',
        u.role === 'patient' ? (u.monitoring ? 'Monitoring' : 'Idle') : '',
      ])
    );
  };

  const exportFallsCsv = () => {
    downloadCsv(
      'safemotion-fall-alerts.csv',
      ['Patient', 'Type', 'Detected At', 'Place', 'Status'],
      visibleFalls.map((f) => [
        f.patient_name,
        f.fall_type,
        formatTime(f.detected_at),
        f.place_label || '',
        f.acknowledged_at ? 'Acknowledged' : 'Open',
      ])
    );
  };

  const exportActivityCsv = () => {
    downloadCsv(
      `safemotion-patient-activity-${activityDays}d.csv`,
      ['Patient', 'Email', 'Walking (min)', 'Sitting (min)', 'Resting (min)', 'Lying (min)', 'Sleeping (min)', 'Falls', 'Last Fall'],
      patientActivity.map((p) => [
        p.full_name,
        p.email,
        minutesText(p.walking_min),
        minutesText(p.sitting_min),
        minutesText(p.resting_min),
        minutesText(p.lying_min),
        minutesText(p.sleeping_min),
        p.falls,
        p.last_fall_at ? formatTime(p.last_fall_at) : '',
      ])
    );
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const sectionLabel = SECTIONS.find((s) => s.id === section)?.label || '';

  return (
    <div className="ad adm">
      <aside className={`ad-side ${menuOpen ? 'open' : ''}`}>
        <div className="dash-side-head">
          <div className="logo ad-logo">SafeMotion <span>AI</span></div>
          <button
            type="button"
            className="dash-menu-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          >
            <Icon name={menuOpen ? 'x' : 'list'} size={20} />
            {openFallsCount > 0 && <span className="dash-menu-badge">{openFallsCount}</span>}
          </button>
        </div>

        <div className="dash-side-drawer">
          <p className="adm-nav-label">Management</p>

          {SECTIONS.map((item) => (
            <button
              key={item.id}
              className={`ad-link ${section === item.id ? 'on' : ''}`}
              onClick={() => {
                setSection(item.id);
                setMenuOpen(false);
              }}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
              {item.id === 'users' && users.length > 0 && (
                <span className="adm-link-count">{users.length}</span>
              )}
              {item.id === 'falls' && openFallsCount > 0 && (
                <span className="adm-link-count alert">{openFallsCount}</span>
              )}
            </button>
          ))}

          <div className="adm-side-foot">
            <div className="adm-side-user">
              <span className="adm-side-avatar">{initials(user.full_name)}</span>
              <div>
                <b>{user.full_name}</b>
                <span>Administrator</span>
              </div>
            </div>
            <button
              className="ad-link"
              onClick={() => {
                setMenuOpen(false);
                handleLogout();
              }}
            >
              <Icon name="logout" size={18} />
              Log out
            </button>
          </div>
        </div>
      </aside>

      <main className="ad-main">
        <header className="adm-header">
          <div>
            <p className="eyebrow">Administrator</p>
            <h2 className="ad-title">{sectionLabel}</h2>
            <p className="muted ad-small">Signed in as {user.full_name}</p>
          </div>
          <div className="adm-header-actions">
            <span className="pill">
              <span className="dot" /> Live sync
            </span>
            <ThemeToggle />
          </div>
        </header>

        {notice && <p className="adm-notice ok">{notice}</p>}
        {error && <p className="adm-notice err">{error}</p>}

        {/* ---------- OVERVIEW ---------- */}
        {section === 'overview' && (
          <>
            <div className="ad-stats">
              <StatCard
                icon="users"
                tone="blue"
                label="Total users"
                value={overview?.total_users ?? '—'}
                note={`+${overview?.new_users_week ?? 0} this week`}
              />
              <StatCard
                icon="profile"
                tone="mint"
                label="Patients"
                value={roleCount.patient ?? 0}
                note="People being monitored"
              />
              <StatCard
                icon="shield"
                tone="lavender"
                label="Caregivers"
                value={roleCount.caregiver ?? 0}
                note="Responsible for patients"
              />
              <StatCard
                icon="alert"
                tone="rose"
                label="Falls this week"
                value={overview?.falls_week ?? 0}
                note={`${overview?.falls_total ?? 0} recorded in total`}
              />
            </div>

            <div className="ad-grid2">
              <section className="glass adm-card">
                <div className="adm-card-head">
                  <div>
                    <h3 className="ad-card-title">Falls, last 7 days</h3>
                    <p className="muted ad-small">Daily confirmed fall events</p>
                  </div>
                  <span className={`adm-badge ${overview?.falls_week > 0 ? 'alert' : 'ok'}`}>
                    {overview?.falls_week ?? 0} this week
                  </span>
                </div>
                <div className="ad-bars">
                  {dailyFalls.map((day) => (
                    <div className="ad-bar-col" key={day.date} title={`${day.count} falls`}>
                      <div
                        className={`ad-bar ${day.count > 0 && day.count === maxFalls ? 'hi' : ''}`}
                        style={{
                          height: day.count ? `${Math.max(10, (day.count / maxFalls) * 100)}%` : '3%',
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="ad-bar-labels">
                  {dailyFalls.map((day) => (
                    <span key={day.date}>{day.label}</span>
                  ))}
                </div>
              </section>

              <section className="glass adm-card">
                <div className="adm-card-head">
                  <div>
                    <h3 className="ad-card-title">Monitoring now</h3>
                    <p className="muted ad-small">Active patient camera sessions</p>
                  </div>
                  <span className={`adm-badge ${monitoredPatients.length > 0 ? 'ok' : 'off'}`}>
                    {monitoredPatients.length} active
                  </span>
                </div>
                {monitoredPatients.length === 0 && (
                  <p className="adm-empty">No patient is being monitored right now.</p>
                )}
                {monitoredPatients.map((p) => {
                  const live = liveStatus[p.id];
                  const fallNow = live?.fall_state === 'Fall Detected';
                  return (
                    <div className="adm-live" key={p.id}>
                      <div>
                        <b>{p.full_name}</b>
                        <p className="muted ad-small">
                          {live?.posture ?? '—'} · {live?.activity ?? '—'}
                        </p>
                      </div>
                      <span className={`adm-badge ${fallNow ? 'alert' : 'ok'}`}>
                        {fallNow ? 'Fall detected' : live?.rest_state ?? 'Monitoring'}
                      </span>
                    </div>
                  );
                })}
              </section>
            </div>

            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Recent fall alerts</h3>
                  <p className="muted ad-small">Latest 5 events across all patients</p>
                </div>
                <button className="btn btn-sm" onClick={() => setSection('falls')}>
                  View all
                </button>
              </div>
              <FallTable rows={falls.slice(0, 5)} />
            </section>

            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Quick actions</h3>
                  <p className="muted ad-small">Common administrative shortcuts</p>
                </div>
              </div>
              <div className="adm-quick-grid">
                <button className="btn btn-sm btn-primary" onClick={() => setModal({ mode: 'create' })}>
                  <Icon name="plus" size={16} /> New user
                </button>
                <button className="btn btn-sm" onClick={() => setSection('activity')}>
                  <Icon name="activity" size={16} /> View activity
                </button>
                <button className="btn btn-sm" onClick={() => setSection('falls')}>
                  <Icon name="alert" size={16} /> Fall alerts
                </button>
                <button className="btn btn-sm" onClick={() => setSection('settings')}>
                  <Icon name="settings" size={16} /> Settings
                </button>
              </div>
            </section>
          </>
        )}

        {/* ---------- USERS ---------- */}
        {section === 'users' && (
          <>
            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">User directory</h3>
                  <p className="muted ad-small">
                    Showing {visibleUsers.length} of {users.length} accounts
                  </p>
                </div>
                <div className="adm-header-actions">
                  <button className="btn btn-sm" onClick={exportUsersCsv} disabled={visibleUsers.length === 0}>
                    Export CSV
                  </button>
                  <button className="btn btn-sm btn-primary" onClick={() => setModal({ mode: 'create' })}>
                    <Icon name="plus" size={16} /> New user
                  </button>
                </div>
              </div>
              <div className="adm-toolbar">
                <div className="adm-search">
                  <Icon name="search" size={16} />
                  <input
                    placeholder="Search by name or email"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select
                  className="adm-select"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                >
                  <option value="all">All roles</option>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </div>

              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Role</th>
                      <th>Linked</th>
                      <th>Active</th>
                      <th>Monitoring</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <b>{u.full_name}</b>
                          <p className="muted ad-small">{u.email}</p>
                        </td>
                        <td><span className="ad-role">{u.role}</span></td>
                        <td>
                          {u.role === 'patient' && `${u.caregiver_count} caregiver(s)`}
                          {u.role === 'caregiver' && `${u.patient_count} patient(s)`}
                          {u.role === 'admin' && <span className="muted">—</span>}
                        </td>
                        <td>
                          <button
                            className={`adm-switch sm ${u.is_active ? 'on' : ''}`}
                            onClick={() => toggleActive(u)}
                            disabled={busy || u.id === user.id}
                            aria-label={u.is_active ? 'Deactivate user' : 'Activate user'}
                          >
                            <span className="adm-knob" />
                          </button>
                        </td>
                        <td>
                          {u.role === 'patient' ? (
                            <span className={`adm-badge ${u.monitoring ? 'ok' : 'off'}`}>
                              {u.monitoring ? 'Monitoring' : 'Idle'}
                            </span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                        <td>
                          <div className="adm-actions">
                            <button className="adm-icon" title="View" onClick={() => openView(u)}>
                              <Icon name="eye" size={16} />
                            </button>
                            <button
                              className="adm-icon"
                              title="Edit"
                              onClick={() => setModal({ mode: 'edit', user: u })}
                            >
                              <Icon name="edit" size={16} />
                            </button>
                            <button
                              className="adm-icon danger"
                              title="Delete"
                              onClick={() => removeUser(u)}
                              disabled={busy || u.id === user.id}
                            >
                              <Icon name="trash" size={16} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {visibleUsers.length === 0 && (
                      <tr>
                        <td colSpan="6" className="muted">No users match this search.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Assign caregiver to patient</h3>
                  <p className="muted ad-small">Link active caregivers with the patients they monitor</p>
                </div>
                <span className="adm-badge ok">{assignments.length} assigned</span>
              </div>
              <form className="ad-form" onSubmit={assign}>
                <div className="field">
                  <label htmlFor="as-caregiver">Caregiver</label>
                  <select
                    id="as-caregiver"
                    value={assignForm.caregiver_id}
                    onChange={(e) => setAssignForm({ ...assignForm, caregiver_id: e.target.value })}
                  >
                    <option value="">Select a caregiver</option>
                    {caregiverOptions.map((c) => (
                      <option key={c.id} value={c.id}>{c.full_name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="as-patient">Patient</label>
                  <select
                    id="as-patient"
                    value={assignForm.patient_id}
                    onChange={(e) => setAssignForm({ ...assignForm, patient_id: e.target.value })}
                  >
                    <option value="">Select a patient</option>
                    {patientOptions.map((p) => (
                      <option key={p.id} value={p.id}>{p.full_name}</option>
                    ))}
                  </select>
                </div>
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  Assign
                </button>
              </form>

              <div className="ad-table-wrap" style={{ marginTop: 16 }}>
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>Caregiver</th>
                      <th>Patient</th>
                      <th>Assigned</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assignments.map((a) => (
                      <tr key={a.id}>
                        <td>{a.caregiver_name}</td>
                        <td>{a.patient_name}</td>
                        <td className="muted">{formatTime(a.created_at)}</td>
                      </tr>
                    ))}
                    {assignments.length === 0 && (
                      <tr>
                        <td colSpan="3" className="muted">No assignments yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {/* ---------- ACTIVITY ---------- */}
        {section === 'activity' && (
          <>
            <div className="adm-fall-summary">
              <div className="glass adm-mini-stat">
                <div className="adm-tile blue"><Icon name="activity" size={20} /></div>
                <div>
                  <strong>{minutesText(totalActivityMinutes)} min</strong>
                  <span>Total recorded ({activityDays}d)</span>
                </div>
              </div>
              <div className="glass adm-mini-stat">
                <div className="adm-tile mint"><Icon name="clock" size={20} /></div>
                <div>
                  <strong>{activityByDay.length}</strong>
                  <span>Active days with data</span>
                </div>
              </div>
              <div className="glass adm-mini-stat">
                <div className="adm-tile rose"><Icon name="alert" size={20} /></div>
                <div>
                  <strong>{activityFallsTotal}</strong>
                  <span>Falls in last {activityDays} days</span>
                </div>
              </div>
            </div>

            <div className="adm-activity-grid">
              <section className="glass adm-card">
                <div className="adm-card-head">
                  <div>
                    <h3 className="ad-card-title">Daily activity</h3>
                    <p className="muted ad-small">Stacked minutes recorded by posture state</p>
                  </div>
                  <div className="adm-filter-pills" role="tablist" aria-label="Activity date range">
                    {[7, 14, 30].map((days) => (
                      <button
                        key={days}
                        type="button"
                        className={`adm-filter-pill ${activityDays === days ? 'on' : ''}`}
                        onClick={() => setActivityDays(days)}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>
                </div>

                <div className="adm-legend">
                  {STATES.map((state) => (
                    <span key={state}>
                      <i style={{ background: STATE_COLOR[state] }} />
                      {state}
                    </span>
                  ))}
                </div>

                {activityByDay.length === 0 ? (
                  <div className="adm-empty-box">
                    <Icon name="activity" size={22} />
                    <p>
                      No activity recorded yet. Activity appears here while a patient is being monitored.
                    </p>
                  </div>
                ) : (
                  <div className="adm-stack-wrap">
                    <div className="adm-stack-chart">
                      {activityByDay.map((day) => (
                        <div className="adm-stack-col" key={day.date} title={`${day.date}: ${minutesText(day.total)} min`}>
                          <span className="adm-stack-total">{minutesText(day.total)}</span>
                          <div
                            className="adm-stack"
                            style={{ height: `${(day.total / maxDayMinutes) * 100}%` }}
                          >
                            {STATES.map((state) =>
                              day.states[state] ? (
                                <div
                                  key={state}
                                  style={{
                                    flexGrow: day.states[state],
                                    background: STATE_COLOR[state],
                                  }}
                                  title={`${state}: ${minutesText(day.states[state])} min`}
                                />
                              ) : null
                            )}
                          </div>
                          <span className="muted ad-small">{day.date.slice(5)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section className="glass adm-card">
                <div className="adm-card-head">
                  <div>
                    <h3 className="ad-card-title">State breakdown</h3>
                    <p className="muted ad-small">Share of total time in last {activityDays} days</p>
                  </div>
                  <span className="adm-badge ok">{minutesText(totalActivityMinutes)} min</span>
                </div>

                <div className="adm-breakdown-list">
                  {STATES.map((state) => {
                    const value = stateTotals[state] || 0;
                    const pct = totalActivityMinutes > 0
                      ? Math.round((value / totalActivityMinutes) * 100)
                      : 0;
                    return (
                      <div className="adm-breakdown-row" key={state}>
                        <div className="adm-breakdown-top">
                          <span className="adm-breakdown-label">
                            <i style={{ background: STATE_COLOR[state] }} />
                            {state}
                          </span>
                          <span className="muted ad-small">
                            <b style={{ color: 'var(--text)' }}>{minutesText(value)} min</b> · {pct}%
                          </span>
                        </div>
                        <div className="adm-breakdown-track">
                          <div
                            className="adm-breakdown-fill"
                            style={{
                              width: `${(value / maxStateMinutes) * 100}%`,
                              background: STATE_COLOR[state],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Patient activity summary</h3>
                  <p className="muted ad-small">
                    Last {activityDays} days across {patientActivity.length} patient(s)
                  </p>
                </div>
                <button className="btn btn-sm" onClick={exportActivityCsv} disabled={patientActivity.length === 0}>
                  Export CSV
                </button>
              </div>
              {patientActivity.length === 0 ? (
                <div className="adm-empty-box">
                  <Icon name="users" size={22} />
                  <p>No patients registered yet.</p>
                </div>
              ) : (
                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>Patient</th>
                        <th>Walking</th>
                        <th>Sitting</th>
                        <th>Resting</th>
                        <th>Lying</th>
                        <th>Sleeping</th>
                        <th>Falls</th>
                        <th>Last fall</th>
                      </tr>
                    </thead>
                    <tbody>
                      {patientActivity.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <div className="adm-user-cell">
                              <span className="adm-row-avatar">{initials(p.full_name)}</span>
                              <div>
                                <b>{p.full_name}</b>
                                <p className="muted ad-small">{p.email}</p>
                              </div>
                            </div>
                          </td>
                          <td>{minutesText(p.walking_min)} min</td>
                          <td>{minutesText(p.sitting_min)} min</td>
                          <td>{minutesText(p.resting_min)} min</td>
                          <td>{minutesText(p.lying_min)} min</td>
                          <td>{minutesText(p.sleeping_min)} min</td>
                          <td>
                            <span className={`adm-badge ${p.falls > 0 ? 'alert' : 'ok'}`}>
                              <span className="adm-status-dot" />
                              {p.falls}
                            </span>
                          </td>
                          <td className="muted ad-small">{formatTime(p.last_fall_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {/* ---------- FALL ALERTS ---------- */}
        {section === 'falls' && (
          <>
            <div className="adm-fall-summary">
              <div className="glass adm-mini-stat">
                <div className="adm-tile blue"><Icon name="activity" size={20} /></div>
                <div>
                  <strong>{falls.length}</strong>
                  <span>Total alerts recorded</span>
                </div>
              </div>
              <div className="glass adm-mini-stat">
                <div className="adm-tile rose"><Icon name="alert" size={20} /></div>
                <div>
                  <strong>{openFallsCount}</strong>
                  <span>Open / awaiting review</span>
                </div>
              </div>
              <div className="glass adm-mini-stat">
                <div className="adm-tile mint"><Icon name="shield" size={20} /></div>
                <div>
                  <strong>{acknowledgedFallsCount}</strong>
                  <span>Acknowledged</span>
                </div>
              </div>
            </div>

            <section className="glass adm-card">
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Fall alert history</h3>
                  <p className="muted ad-small">
                    Showing {visibleFalls.length} of {falls.length} events, newest first
                  </p>
                </div>
                <button className="btn btn-sm" onClick={exportFallsCsv} disabled={visibleFalls.length === 0}>
                  Export CSV
                </button>
              </div>

              <div className="adm-toolbar">
                <div className="adm-search">
                  <Icon name="search" size={16} />
                  <input
                    placeholder="Search patient, type, or place"
                    value={fallSearch}
                    onChange={(e) => setFallSearch(e.target.value)}
                  />
                </div>
                <div className="adm-filter-pills" role="tablist" aria-label="Filter falls by status">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'open', label: 'Open' },
                    { id: 'acknowledged', label: 'Acknowledged' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`adm-filter-pill ${fallFilter === item.id ? 'on' : ''}`}
                      onClick={() => setFallFilter(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <FallTable
                rows={visibleFalls}
                emptyText={
                  falls.length === 0
                    ? 'No fall alerts recorded yet.'
                    : 'No fall alerts match your current search or filter.'
                }
              />
            </section>
          </>
        )}

        {/* ---------- SETTINGS ---------- */}
        {section === 'settings' && (
          <div className="adm-settings-grid">
            <section className="glass adm-card" style={{ marginBottom: 0 }}>
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Access control</h3>
                  <p className="muted ad-small">Manage how new accounts can join SafeMotion AI</p>
                </div>
                <span className={`adm-badge ${settings.public_registration ? 'ok' : 'off'}`}>
                  {settings.public_registration ? 'Open' : 'Restricted'}
                </span>
              </div>

              <div className="adm-setting-row">
                <div className="adm-setting-main">
                  <div className="adm-tile blue"><Icon name="users" size={20} /></div>
                  <div>
                    <b style={{ display: 'block', marginBottom: 4 }}>Public registration</b>
                    <p className="muted ad-small">
                      When enabled, anyone can create a Caregiver or Patient account from the Register page.
                      When disabled, only administrators can create new users from the Users section.
                    </p>
                  </div>
                </div>
                <button
                  className={`adm-switch ${settings.public_registration ? 'on' : ''}`}
                  onClick={toggleRegistration}
                  disabled={busy}
                  aria-pressed={settings.public_registration}
                  aria-label="Toggle public registration"
                  style={{ flexShrink: 0 }}
                >
                  <span className="adm-knob" />
                </button>
              </div>
            </section>

            <section className="glass adm-card" style={{ marginBottom: 0 }}>
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">System status</h3>
                  <p className="muted ad-small">Live configuration summary</p>
                </div>
              </div>
              <div className="adm-setting-info">
                <div className="adm-info-row">
                  <span>Auto-refresh interval</span>
                  <b>{REFRESH_MS / 1000}s</b>
                </div>
                <div className="adm-info-row">
                  <span>Total accounts</span>
                  <b>{users.length}</b>
                </div>
                <div className="adm-info-row">
                  <span>Caregiver assignments</span>
                  <b>{assignments.length}</b>
                </div>
                <div className="adm-info-row">
                  <span>Tracked fall alerts</span>
                  <b>{falls.length}</b>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ---------- PROFILE ---------- */}
        {section === 'profile' && (
          <div className="adm-profile-grid">
            <section className="glass adm-profile-card">
              <div className="adm-profile-banner" />
              <div className="adm-profile-body">
                <div className="adm-avatar">{initials(user.full_name)}</div>
                <h3 className="ad-card-title" style={{ marginBottom: 2 }}>{user.full_name}</h3>
                <p className="muted ad-small" style={{ marginBottom: 12 }}>{user.email}</p>
                <span className="adm-badge ok">
                  <span className="adm-status-dot" /> Administrator
                </span>

                <div className="adm-profile-meta">
                  <div><span>Account ID</span><b>#{user.id}</b></div>
                  <div><span>Role</span><b style={{ textTransform: 'capitalize' }}>{user.role}</b></div>
                  <div><span>Status</span><b style={{ color: 'var(--ok)' }}>Active</b></div>
                </div>
              </div>
            </section>

            <section className="glass adm-card" style={{ marginBottom: 0 }}>
              <div className="adm-card-head">
                <div>
                  <h3 className="ad-card-title">Security &amp; password</h3>
                  <p className="muted ad-small">Update your administrator password (min. 8 characters)</p>
                </div>
                <div className="adm-tile lavender" style={{ width: 40, height: 40 }}>
                  <Icon name="lock" size={18} />
                </div>
              </div>
              <form onSubmit={changeOwnPassword}>
                <div className="field">
                  <label htmlFor="pw-new">New password</label>
                  <div className="auth-pw-wrap">
                    <input
                      id="pw-new"
                      type={showPw ? 'text' : 'password'}
                      placeholder="Min. 8 characters"
                      autoComplete="new-password"
                      value={pwForm.password}
                      onChange={(e) => setPwForm({ ...pwForm, password: e.target.value })}
                      required
                    />
                    <button
                      type="button"
                      className="auth-pw-toggle"
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                    >
                      {showPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="pw-confirm">Confirm new password</label>
                  <input
                    id="pw-confirm"
                    type={showPw ? 'text' : 'password'}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    value={pwForm.confirm}
                    onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
                    required
                  />
                </div>
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  {busy ? 'Updating…' : 'Update password'}
                </button>
              </form>
            </section>
          </div>
        )}
      </main>

      {modal && (modal.mode === 'create' || modal.mode === 'edit') && (
        <UserModal
          mode={modal.mode}
          target={modal.user}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={saveUser}
        />
      )}

      {modal && modal.mode === 'view' && (
        <ViewModal detail={modal.detail} onClose={() => setModal(null)} />
      )}
    </div>
  );
}