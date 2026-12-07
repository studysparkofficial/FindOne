import { describe, expect, it } from 'vitest';
import {
  COUNTRIES_AND_STATES,
  formatPublicLocation,
  getCountryLanguageProfile,
  getStatesForCountry,
  resolveCountryName,
  resolveStateName,
} from './locations.js';

describe('locations catalog and privacy formatting', () => {
  it('includes all Indian states and UTs plus global countries', () => {
    expect(COUNTRIES_AND_STATES.length).toBeGreaterThanOrEqual(30);
    const indiaStates = getStatesForCountry('India');
    expect(indiaStates).toContain('Delhi');
    expect(indiaStates).toContain('Maharashtra');
    expect(indiaStates).toContain('Karnataka');
    expect(indiaStates).toContain('Ladakh');
    expect(indiaStates.length).toBe(36);
  });

  it('normalizes country and state ISO codes and names', () => {
    expect(resolveCountryName('IN')).toBe('India');
    expect(resolveCountryName('us')).toBe('United States');
    expect(resolveStateName('India', 'DL')).toBe('Delhi');
    expect(resolveStateName('India', 'MH')).toBe('Maharashtra');
    expect(resolveStateName('United States', 'CA')).toBe('California');
  });

  it('enforces location visibility and restricts minor_13_17 to country-only publicly', () => {
    expect(
      formatPublicLocation({
        country: 'India',
        state: 'Delhi',
        locationVisibility: 'state_country',
        ageGroup: 'adult_18_plus',
      }),
    ).toEqual({
      country: 'India',
      state: 'Delhi',
    });

    expect(
      formatPublicLocation({
        country: 'India',
        state: 'Delhi',
        locationVisibility: 'country_only',
        ageGroup: 'adult_18_plus',
      }),
    ).toEqual({
      country: 'India',
      state: '',
    });

    expect(
      formatPublicLocation({
        country: 'India',
        state: 'Delhi',
        locationVisibility: 'hidden',
        ageGroup: 'adult_18_plus',
      }),
    ).toEqual({
      country: '',
      state: '',
    });

    expect(
      formatPublicLocation({
        country: 'India',
        state: 'Delhi',
        locationVisibility: 'state_country',
        ageGroup: 'minor_13_17',
      }),
    ).toEqual({
      country: 'India',
      state: '',
    });
  });

  it('resolves native language, cultural flavor, and timezone offset for countries and states', () => {
    const japan = getCountryLanguageProfile('Japan', 'Tokyo');
    expect(japan.country).toBe('Japan');
    expect(japan.languageName).toBe('Japanese');
    expect(japan.isEnglishPrimary).toBe(false);
    expect(japan.timezoneOffsetMinutes).toBe(540);

    const korea = getCountryLanguageProfile('South Korea', 'Seoul');
    expect(korea.languageName).toBe('Korean');
    expect(korea.timezoneOffsetMinutes).toBe(540);

    const karnataka = getCountryLanguageProfile('India', 'Karnataka');
    expect(karnataka.culturalSpots).toContain('Indiranagar');
    expect(karnataka.bilingualHint).toContain('Bengaluru');

    const quebec = getCountryLanguageProfile('Canada', 'Quebec');
    expect(quebec.languageName).toBe('French / English');
    expect(quebec.isEnglishPrimary).toBe(false);
  });
});
