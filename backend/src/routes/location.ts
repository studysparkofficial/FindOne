import { Router } from 'express';
import { COUNTRIES_AND_STATES } from '../data/locations.js';
import { detectIpLocation } from '../services/ipLocation.js';

export const locationRouter = Router();

locationRouter.get('/countries', (_req, res) => {
  res.json({ countries: COUNTRIES_AND_STATES });
});

locationRouter.get('/detect', (req, res) => {
  const detected = detectIpLocation(req);
  res.json(detected);
});
