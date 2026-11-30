import { parseFirebaseConfig } from '../root/config.js';

export default function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') return response.status(405).end();
  const siteKey = process.env.FIRELENS_RECAPTCHA_SITE_KEY;
  if (!siteKey || !process.env.FIRELENS_PUBLIC_FIREBASE_CONFIG) return response.status(503).json({ configured: false });
  try {
    return response.json({ config: parseFirebaseConfig(process.env.FIRELENS_PUBLIC_FIREBASE_CONFIG), siteKey });
  } catch {
    return response.status(503).json({ configured: false });
  }
}
