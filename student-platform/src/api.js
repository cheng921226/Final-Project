const configuredApiUrl = process.env.REACT_APP_API_URL;

if (!configuredApiUrl) {
  throw new Error('REACT_APP_API_URL is not configured');
}

export const API_URL = configuredApiUrl.replace(/\/+$/, '');