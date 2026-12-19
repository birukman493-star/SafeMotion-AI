const BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const PUBLIC_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/registration-status',
]);

function readToken() {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
}

function extractErrorMessage(data, fallback) {
  if (typeof data?.detail === 'string' && data.detail) return data.detail;
  if (Array.isArray(data?.detail) && data.detail.length > 0) {
    const first = data.detail[0];
    if (typeof first?.msg === 'string') return first.msg;
  }
  return fallback;
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = readToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && !PUBLIC_AUTH_PATHS.has(path)) {
      window.dispatchEvent(new CustomEvent('safemotion:unauthorized'));
    }
    const fallback =
      res.status === 502 || res.status === 503 || res.status === 504
        ? 'Backend server is not responding. Make sure the backend server is running.'
        : 'Request failed.';
    const error = new Error(extractErrorMessage(data, fallback));
    error.status = res.status;
    throw error;
  }
  return data;
}

// Auth
export const getRegistrationStatus = () => request('/auth/registration-status');

export const register = (payload) =>
  request('/auth/register', { method: 'POST', body: payload });

export const login = (email, password) =>
  request('/auth/login', { method: 'POST', body: { email, password } });

export const getMe = () => request('/auth/me');

export const forgotPassword = (email) =>
  request('/auth/forgot-password', { method: 'POST', body: { email } });

export const resetPassword = (token, password) =>
  request('/auth/reset-password', { method: 'POST', body: { token, password } });

// Dashboards
export const getDashboard = (role) => request(`/${role}/dashboard`);

// Profile
export const getProfile = () => request('/profile');
export const savePhone = (phone) =>
  request('/profile/phone', { method: 'PUT', body: { phone } });
export const savePlace = (placeLabel) =>
  request('/profile/place', { method: 'PUT', body: { place_label: placeLabel } });
export const updateName = (fullName) =>
  request('/profile/name', { method: 'PUT', body: { full_name: fullName } });

// Patient: monitoring
export const startMonitoring = (position) =>
  request('/monitor/start', { method: 'POST', body: position || {} });
export const stopMonitoring = () => request('/monitor/stop', { method: 'POST' });
export const getMyFalls = () => request('/patient/falls');
export const getPatientSummary = () => request('/patient/summary');
export const getPatientActivity = (days = 7) => request(`/patient/activity?days=${days}`);

// Patient: live camera view.
// Reads the MJPEG stream with the login header and calls onFrame(blob) for each frame.
export async function streamPreviewFrames(onFrame, signal) {
  const token = readToken();

  const res = await fetch(`${BASE_URL}/monitor/stream.mjpeg`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
    signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(
      typeof data.detail === 'string' ? data.detail : `Camera stream error (${res.status}).`
    );
  }

  const reader = res.body.getReader();
  let buffer = new Uint8Array(0);

  const append = (chunk) => {
    const merged = new Uint8Array(buffer.length + chunk.length);
    merged.set(buffer);
    merged.set(chunk, buffer.length);
    buffer = merged;
  };

  // Find a two-byte JPEG marker, such as 0xFF 0xD8 (start) or 0xFF 0xD9 (end)
  const findMarker = (second, from) => {
    for (let i = from; i < buffer.length - 1; i += 1) {
      if (buffer[i] === 0xff && buffer[i + 1] === second) return i;
    }
    return -1;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    append(value);

    // Pull out every complete JPEG frame in the buffer
    while (true) {
      const start = findMarker(0xd8, 0);
      if (start === -1) {
        buffer = new Uint8Array(0);
        break;
      }

      const end = findMarker(0xd9, start + 2);
      if (end === -1) {
        buffer = buffer.slice(start);
        break;
      }

      const frame = buffer.slice(start, end + 2);
      buffer = buffer.slice(end + 2);
      onFrame(new Blob([frame], { type: 'image/jpeg' }));
    }
  }
}

// Live status: a patient omits patientId; a caregiver or admin passes the patient's id
export const getMonitorStatus = (patientId) =>
  request(patientId ? `/monitor/status?patient_id=${patientId}` : '/monitor/status');

// Patient: caregiver contact and assistance
export const getMyCaregivers = () => request('/patient/caregivers');
export const requestAssistance = (position) =>
  request('/patient/assistance-requests', { method: 'POST', body: position || {} });
export const getLatestAssistance = () =>
  request('/patient/assistance-requests/latest');

// Caregiver
export const getAssignedPatients = () => request('/caregiver/patients');
export const getPatientFalls = (patientId) =>
  request(`/caregiver/patients/${patientId}/falls`);
export const getCaregiverAlerts = (limit = 200) =>
  request(`/caregiver/alerts?limit=${limit}`);
export const getCaregiverActivity = (patientId, days = 7) =>
  request(`/caregiver/patients/${patientId}/activity?days=${days}`);
export const acknowledgeFall = (fallId) =>
  request(`/caregiver/falls/${fallId}/acknowledge`, { method: 'POST' });
export const getCaregiverContacts = () => request('/caregiver/contacts');
export const getOpenAssistance = () => request('/caregiver/assistance-requests');
export const acknowledgeAssistance = (requestId) =>
  request(`/caregiver/assistance-requests/${requestId}/acknowledge`, { method: 'POST' });

// Admin: overview, users, settings, activity
export const getAdminOverview = () => request('/admin/overview');
export const getAdminUsers = () => request('/admin/users');
export const getAdminUser = (id) => request(`/admin/users/${id}`);
export const createAdminUser = (payload) =>
  request('/admin/users', { method: 'POST', body: payload });
export const updateAdminUser = (id, payload) =>
  request(`/admin/users/${id}`, { method: 'PUT', body: payload });
export const deleteAdminUser = (id) =>
  request(`/admin/users/${id}`, { method: 'DELETE' });
export const getAdminSettings = () => request('/admin/settings');
export const saveAdminSettings = (publicRegistration) =>
  request('/admin/settings', {
    method: 'PUT',
    body: { public_registration: publicRegistration },
  });
export const getAdminActivity = (days = 7) => request(`/admin/activity?days=${days}`);
export const getAdminPatientActivity = (days = 7) =>
  request(`/admin/patients/activity?days=${days}`);
export const getAdminFalls = (limit = 30) => request(`/admin/falls?limit=${limit}`);

// Admin: assignments
export const getAssignments = () => request('/admin/assignments');
export const createAssignment = (caregiverId, patientId) =>
  request('/admin/assignments', {
    method: 'POST',
    body: { caregiver_id: caregiverId, patient_id: patientId },
  });

// Contact form (public)
export const sendContact = (payload) =>
  request('/contact', { method: 'POST', body: payload });

// Speech (offline Amharic and Afaan Oromo voices, generated on the server)
export async function getSpeechAudio(language, kind) {
  const token = readToken();
  const params = new URLSearchParams({ language, kind });

  const res = await fetch(`${BASE_URL}/speak?${params.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Voice not ready.');
  }
  return res.blob();
}