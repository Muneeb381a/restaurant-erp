import { describe, expect, it } from 'vitest';
import { parseAddress } from './address';

describe('the restaurant address', () => {
  it('accepts the cloud address with the restaurant code, with or without https://', () => {
    expect(parseAddress('https://restaurant-erp-black.vercel.app/r/shah-e-lasani')).toEqual({
      url: 'https://restaurant-erp-black.vercel.app/r/shah-e-lasani/',
      origin: 'https://restaurant-erp-black.vercel.app',
    });
    expect(parseAddress('  restaurant-erp-black.vercel.app/r/test/ ')?.url).toBe(
      'https://restaurant-erp-black.vercel.app/r/test/',
    );
  });
  it("allows plain http only on the restaurant's own network", () => {
    expect(parseAddress('http://192.168.1.20:8080')?.url).toBe('http://192.168.1.20:8080/');
    expect(parseAddress('http://localhost:5173/')?.origin).toBe('http://localhost:5173');
    expect(parseAddress('http://example.com')).toBeNull();
  });
  it('refuses nonsense, other schemes and addresses with a password', () => {
    expect(parseAddress('')).toBeNull();
    expect(parseAddress('   ')).toBeNull();
    expect(parseAddress('ftp://example.com')).toBeNull();
    expect(parseAddress('https://user:pw@example.com')).toBeNull();
    expect(parseAddress('http://')).toBeNull();
  });
});
