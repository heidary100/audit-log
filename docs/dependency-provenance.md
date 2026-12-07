# M2 dependency provenance (verified 2026-12-07)

Exact versions are pinned in `apps/api/package.json`; the lockfile records the
resolved integrity. This record covers the security-critical M2 additions.
No floating versions and no bespoke RFC 8785 canonicalizer are used.

| Package | Version | License | Registry integrity (sha512) | SLSA provenance |
|---|---|---|---|---|
| `canonicalize` | 5.1.0 | Apache-2.0 | `bab9+WefZljqQ8jT0qRwVmTyzAUU63K97QIQD3agynIBrb6sa5M2eAy8Hv8K3p4V9+ONVYZKtGYl4Dg+/5Gumw==` | npm attestation `https://registry.npmjs.org/-/npm/v1/attestations/canonicalize@5.1.0` (SLSA v1) |
| `@humanwhocodes/momoa` | 3.3.13 | Apache-2.0 | `AbKq3EW41+HY6pNMJgAOrz68iyiTTf0Nr1JRHHfuG5zwniJ9Dw8J3U7oa1I2ptpqYwmEf1sXKOGK6lbdZ9eqmg==` | npm attestation `.../@humanwhocodes%2fmomoa@3.3.13` (SLSA v1) |
| `amqplib` | 2.4.3 | MIT | `WWdpwphKYa2UxVYXqN1QjBdgs5j7pcGPmmLqz+wcvyRdp7bsM+SWP17wMFvYepziVseGLutYsvlV7tnjg/9W0Q==` | npm attestation `.../amqplib@2.4.3` (SLSA v1) |
| `pg` | 8.23.1 | MIT | `aL96AHANtWjPLDOLqnhx+ngp9+UK7ETEU8VJrDCGvsSSi/mGLcWYsS6Herg7lmaBJe4uwrfqsa7gTEFaSizDoQ==` | none published |
| `fast-check` | 4.11.0 | MIT | `V4Uc238rhQOdQlc+Gz7JG6SGBtrWnWL8d/6RyiBeCMcNKMhF6DZ0KkAVHJSyNV5r4lA0PmIpZ6iRpTVoz4qjoA==` | npm attestation `.../fast-check@4.11.0` (SLSA v1) |
| `@types/pg` | 8.23.1 | MIT | `fKVHpikPdg4GKks3JuLEhvwSyvwzF23hnabPy6DD8ljVbC7+6J5dQzdv4arV6jqq57djnMgs1HKBxX4P8aBI3A==` | none published |
| `@types/amqplib` | 2.2.1 | MIT | `P/mqQzKg3EGkgYGlYCVxukVFbUUq9tQVMACF273hSzfdh2KLa2KswNSRz/TYUxeHUDWdXlEdImMpPEtkwbSHNQ==` | none published |
| `jose` (M3) | 6.3.0 | MIT | `LlJZRLi7aBKfJWPFaikQ28HrxWWDU6a0j6zW0L/N+4rpZ5zdTWuf6QlBwGlsJufZuh/rajqt1Hx4JIZ6LaSqFg==` | npm attestation `https://registry.npmjs.org/-/npm/v1/attestations/jose@6.3.0` (SLSA v1) |
| `yaml` (M3 tests) | 2.9.1 | ISC | `3NxN8+78OdzbT7C/WjGsyfPAtJaN3FNDsWxv7Y7mcDsT/oOmgW8BpyQQFFBnvZE3j9Y2Sdz1ULFLezL7Eb2yFw==` | none required for test-only use |

## Maintenance status (checked 2026-12-07)

`canonicalize@5.1.0`, `@humanwhocodes/momoa@3.3.13`, `amqplib@2.4.3`,
`pg@8.23.1` and `fast-check@4.11.0` are the current published releases at
verification time; each is actively maintained. `@types/amqplib@2.2.1` is a
deprecated empty stub (see below). No package is unmaintained or abandoned.

## Notes

- `canonicalize@5.1.0`: Apache-2.0; exact version; verified provenance.
- `@humanwhocodes/momoa@3.3.13`: Apache-2.0; exact version; verified provenance.
- `amqplib@2.4.3` ships its own TypeScript declarations. The repository also
  pins `@types/amqplib@2.2.1` because the M2 task requested the package name;
  that version is a deprecated empty stub and contributes no types. It is not
  a runtime dependency and should be removed in a later dependency review.
- `pg@8.23.1` publishes no SLSA attestation; the exact version and lockfile
  integrity are still pinned and verified.
- `jose@6.3.0` (M3 JWT/JWKS verification): MIT; exact version; npm SLSA v1
  provenance attestation; no bespoke JWT parser or HMAC verifier is used.
- `yaml@2.9.1` (M3 integration tests only): ISC; exact version; used to read
  the canonical OpenAPI source for response-schema validation.
- License texts are present in each package under `node_modules`. The
  short-form notice is `apps/api/THIRD_PARTY_NOTICES.md`.
- `pnpm install --frozen-lockfile` verifies the lockfile integrity on install.
