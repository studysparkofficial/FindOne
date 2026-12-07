import type { Request } from 'express';
import geoip from 'geoip-lite';
import { resolveCountryName, resolveStateName } from '../data/locations.js';

export interface DetectedIpLocation {
  detected: boolean;
  country: string | null;
  state: string | null;
  city: string | null;
  source: 'header' | 'geoip' | 'local';
}

function isPrivateOrLocalIp(rawIp: string): boolean {
  const ip = rawIp.replace(/^::ffff:/i, '').trim();
  if (!ip) return true;
  if (ip === '::1' || ip === '127.0.0.1' || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || ip.toLowerCase().startsWith('fe80:')) return true;
  return false;
}

export function extractPublicClientIp(req: Request): string | null {
  const candidates: string[] = [];

  const cfIp = req.header('cf-connecting-ip');
  if (cfIp) candidates.push(cfIp);

  const xff = req.header('x-forwarded-for');
  if (xff) {
    for (const part of xff.split(',')) {
      candidates.push(part.trim());
    }
  }

  const realIp = req.header('x-real-ip');
  if (realIp) candidates.push(realIp);

  if (req.ip) candidates.push(req.ip);

  for (const raw of candidates) {
    const normalized = raw.replace(/^::ffff:/i, '').trim();
    if (normalized && !isPrivateOrLocalIp(normalized)) {
      return normalized;
    }
  }
  return null;
}

function sanitizeHeaderValue(val?: string | null): string {
  const clean = (val ?? '').trim();
  if (!clean || clean === 'ZZ' || clean === 'XX' || clean.toLowerCase() === 'unknown') {
    return '';
  }
  return clean;
}

/**
 * Resolves approximate region (country + state/city) from trusted platform geo headers
 * or offline geoip-lite database without external API limits and without returning raw IPs.
 */
export function detectIpLocation(req: Request): DetectedIpLocation {
  const headerCountryRaw =
    sanitizeHeaderValue(req.header('x-appengine-country')) ||
    sanitizeHeaderValue(req.header('cf-ipcountry')) ||
    sanitizeHeaderValue(req.header('x-vercel-ip-country'));
  const headerRegionRaw =
    sanitizeHeaderValue(req.header('x-appengine-region')) ||
    sanitizeHeaderValue(req.header('x-vercel-ip-country-region'));
  const headerCityRaw =
    sanitizeHeaderValue(req.header('x-appengine-city')) ||
    sanitizeHeaderValue(req.header('x-vercel-ip-city'));

  if (headerCountryRaw) {
    const country = resolveCountryName(headerCountryRaw);
    const state = headerRegionRaw ? resolveStateName(country, headerRegionRaw) : '';
    if (country) {
      return {
        detected: true,
        country,
        state: state || null,
        city: headerCityRaw || null,
        source: 'header',
      };
    }
  }

  const publicIp = extractPublicClientIp(req);
  if (publicIp) {
    const lookup = geoip.lookup(publicIp);
    if (lookup?.country) {
      const country = resolveCountryName(lookup.country);
      const state = lookup.region ? resolveStateName(country, lookup.region) : '';
      return {
        detected: Boolean(country),
        country: country || null,
        state: state || null,
        city: lookup.city || null,
        source: 'geoip',
      };
    }
  }

  return {
    detected: false,
    country: null,
    state: null,
    city: null,
    source: 'local',
  };
}
