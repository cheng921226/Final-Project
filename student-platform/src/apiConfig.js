const configuredApiUrl = process.env.REACT_APP_API_URL || 'https://final-project-hc7h.onrender.com';

const API_URL = configuredApiUrl.replace(/\/+$/, '');

export default API_URL;
