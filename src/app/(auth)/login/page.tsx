'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AuthError, endRemoteSession, fetchAuthProviders, login } from '@/lib/auth/client';
import { Button, Field, PasswordInput, TextInput } from '@/components/ui';
import { GoogleIcon } from '@/components/google-icon';
import { useSession } from '@/components/providers';
import { LegalLinks } from '@/components/legal-links';
import { googleFailureMessage } from '@/lib/auth/google-feedback';
import { parseReturnPath } from '@/lib/domain/return-path';
import { loginSchema, sessionResponseSchema } from '@/lib/domain/validation';
import { TurnstileChallenge } from '@/components/turnstile-challenge';

/**
 * Foto del acceso, en un solo sitio. Se puede usar un archivo distinto para
 * teléfono, tablet vertical y pantallas apaisadas.
 */
const LOGIN_PHOTO = {
  '--login-photo-phone': 'url(/login/phone.webp)',
  '--login-photo-tablet': 'url(/login/tablet.webp)',
  '--login-photo-wide': 'url(/login/wide.webp)',
} as React.CSSProperties;

const subscribeToNothing = () => () => undefined;
const cameFromDeletion = () => new URLSearchParams(window.location.search).get('account') === 'deleted';

export default function LoginPage() {
  const router = useRouter();
  const { profile, loading, refreshProfile } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [challenge, setChallenge] = useState<{ enabled: boolean; siteKey: string | null } | null>(null);
  const [challengeToken, setChallengeToken] = useState<string>();
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const hasGoogleFailure = useRef(false);
  // El HTML prerenderizado no conoce la URL: el servidor siempre muestra el subtítulo normal.
  const accountDeleted = useSyncExternalStore(subscribeToNothing, cameFromDeletion, () => false);
  const canSubmit = !submitting && loginSchema.safeParse({ email, password }).success &&
    challenge !== null && (!challenge.enabled || Boolean(challengeToken));

  function safeReturnPath(): string {
    return parseReturnPath(new URL(window.location.href).searchParams.get('next')) ?? '/';
  }

  useEffect(() => {
    let cancelled = false;
    const url = new URL(window.location.href);
    const googleError = googleFailureMessage(url.searchParams.get('google'));
    if (googleError) {
      hasGoogleFailure.current = true;
      url.searchParams.delete('google');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    if (!loading && profile && !hasGoogleFailure.current) {
      if (url.searchParams.get('reauth') !== '1') router.replace(safeReturnPath());
      else void fetch('/api/auth/session', { cache: 'no-store' }).then(async (response) => {
        if (!response.ok) return;
        const parsed = sessionResponseSchema.safeParse(await response.json());
        if (cancelled || !parsed.success || !parsed.data.authenticated) return;
        if (parsed.data.profile.userId === profile.userId) router.replace(safeReturnPath());
        else {
          // También cubre el retorno OAuth: no dejar una cookie ajena activa.
          const revoked = await endRemoteSession().then(() => true).catch(() => false);
          if (!cancelled) setError(revoked
            ? 'La sesión pertenece a otra cuenta y fue cerrada. Inicia sesión con la cuenta de este dispositivo.'
            : 'La sesión pertenece a otra cuenta y no pudo cerrarse. Revisa la conexión y vuelve a iniciar sesión; tus datos locales se conservaron.');
        }
      }).catch(() => undefined);
    }
    void fetchAuthProviders()
      .then((providers) => {
        if (googleError) setError(googleError);
        setGoogleEnabled(providers.google);
        setChallenge(providers.turnstile ?? { enabled: false, siteKey: null });
      })
      .catch(() => {
        if (googleError) setError(googleError);
        else setError('No se pudo cargar la protección de acceso. Revisa la conexión y recarga la página.');
        setGoogleEnabled(false);
      });
    return () => { cancelled = true; };
  }, [loading, profile, router]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    try {
      const recovering = new URL(window.location.href).searchParams.get('reauth') === '1';
      await login({ email, password, turnstileToken: challengeToken }, recovering ? profile?.userId : undefined);
      await refreshProfile(); // sincroniza el contexto de sesión con IndexedDB
      router.replace(safeReturnPath());
    } catch (err) {
      setError(err instanceof AuthError ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setSubmitting(false);
      setChallengeToken(undefined);
      setChallengeAttempt(value => value + 1);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-[#F3EFEA] relative overflow-hidden tablet:items-center tablet:justify-center tablet:gap-6 tablet:bg-background tablet:px-4 tablet:py-8 tablet:landscape:grid tablet:landscape:grid-cols-[min(48vw,46rem,90dvh)_minmax(0,1fr)] tablet:landscape:grid-rows-[1fr_auto_auto_1fr_auto] tablet:landscape:justify-items-center tablet:landscape:gap-0 tablet:landscape:overflow-visible tablet:landscape:p-0 tablet:portrait:gap-4 tablet:portrait:py-4">
      {/* Teléfono: el hueco que deje la hoja. Tablet vertical: lámina centrada. Apaisado: columna completa.
          Las proporciones siguen a cada recorte: ver LOGIN_PHOTO. */}
      <div
        className="relative -mb-8 min-h-52 flex-1 bg-[image:var(--login-photo-phone)] bg-cover bg-[position:50%_50%] low:min-h-28 tablet:static tablet:mb-0 tablet:min-h-0 tablet:flex-none tablet:bg-[image:var(--login-photo-tablet)] tablet:landscape:bg-[image:var(--login-photo-wide)] tablet:order-2 tablet:aspect-[9/10] tablet:h-[34dvh] tablet:shrink-0 tablet:rounded-3xl tablet:bg-[position:50%_50%] tablet:landscape:bg-[position:80%_50%] tablet:shadow-card tablet:landscape:sticky tablet:landscape:col-start-1 tablet:landscape:row-start-1 tablet:landscape:row-end-[-1] tablet:landscape:aspect-auto tablet:landscape:h-dvh tablet:landscape:w-full tablet:landscape:self-start tablet:landscape:rounded-none tablet:landscape:shadow-none tablet:portrait:h-[clamp(12.5rem,calc(100dvh-51.5rem),34dvh)]"
        style={LOGIN_PHOTO}
        data-testid="login-photo"
      >
        {/* Velo claro para que la marca se lea sobre la foto. */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(105%_95%_at_12%_38%,rgba(243,239,234,0.78)_0%,rgba(243,239,234,0.55)_45%,rgba(243,239,234,0)_100%)] tablet:hidden" />
      </div>
      
      {/* Marca: sobre la foto en el teléfono, apilada o en una fila según la altura. */}
      <div className="absolute inset-x-0 top-0 z-10 px-6 pt-8 low:pt-3 tablet:relative tablet:order-1 tablet:w-auto tablet:p-0 tablet:text-center tablet:landscape:col-start-2 tablet:landscape:row-start-2 tablet:landscape:pt-4 tablet:landscape:short:pt-2">
        <div className="low:flex low:flex-wrap low:items-center low:gap-x-3 tablet:mb-2 tablet:landscape:mb-0 tablet:landscape:flex tablet:landscape:flex-wrap tablet:landscape:items-center tablet:landscape:justify-center tablet:landscape:gap-x-3">
          <div className="mb-2 flex items-center low:mb-0 tablet:mb-2 tablet:justify-center tablet:landscape:mb-0">
            <svg className="h-10 w-10 low:h-9 low:w-9 tablet:h-12 tablet:w-12 tablet:landscape:h-9 tablet:landscape:w-9" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 7a2.2 2.2 0 1 1 2.2-2.2" />
              <path d="M12 7v2.5L3.6 15.3a1.6 1.6 0 0 0 .9 2.9h15a1.6 1.6 0 0 0 .9-2.9L12 9.5" />
            </svg>
          </div>
          <h1 className="font-heading text-4xl text-text-primary tracking-tight mb-1 low:mb-0 tablet:mb-1 tablet:landscape:mb-0">My Closet</h1>
          <p className="text-lg text-text-primary leading-snug low:w-full low:text-base tablet:text-text-secondary tablet:landscape:w-full tablet:landscape:text-base tablet:landscape:short:text-sm">
            Tu armario digital<br className="low:hidden tablet:landscape:hidden" /> siempre contigo.
          </p>
        </div>
      </div>

      {/* Bottom Sheet Card */}
      <div className="relative z-20 mt-auto w-full bg-surface rounded-t-[2rem] shadow-[0_-8px_32px_rgba(0,0,0,0.08)] px-6 pt-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] tablet:order-3 tablet:mt-0 tablet:w-full tablet:max-w-[26rem] tablet:rounded-3xl tablet:border tablet:border-border tablet:p-8 tablet:shadow-card tablet:landscape:contents tablet:portrait:p-6">
        <div
          data-testid="login-panel"
          className="max-w-md mx-auto tablet:landscape:col-start-2 tablet:landscape:row-start-3 tablet:landscape:mt-4 tablet:landscape:w-[min(26rem,calc(100%-2rem))] tablet:landscape:rounded-3xl tablet:landscape:border tablet:landscape:border-border tablet:landscape:bg-surface tablet:landscape:px-8 tablet:landscape:py-6 tablet:landscape:shadow-card tablet:landscape:short:mt-2 tablet:landscape:short:px-6 tablet:landscape:short:py-4"
        >
          <form onSubmit={handleSubmit} className="space-y-2.5 tablet:space-y-3 tablet:landscape:short:space-y-2" noValidate>
            <div className="tablet:portrait:mb-4">
              <h2 className="text-xl font-semibold text-text-primary mb-1 tablet:text-2xl tablet:landscape:short:text-xl">Te damos la bienvenida</h2>
              {accountDeleted ? (
                <p role="status" className="text-sm font-semibold text-text-primary">Tu cuenta se eliminó y sus datos se borraron de este dispositivo.</p>
              ) : (
                <p className="text-sm text-text-secondary">Inicia sesión para entrar en tu armario.</p>
              )}
            </div>

            <Field label="Correo electrónico">
              <div className="relative">
                <span className="absolute inset-y-0 left-3 flex items-center text-text-muted pointer-events-none">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7l8 5 8-5M4 7v10a2 2 0 002 2h12a2 2 0 002-2V7M4 7a2 2 0 012-2h12a2 2 0 012 2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </span>
                <TextInput
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 !text-base"
                  required
                />
              </div>
            </Field>
            <div className="relative">
              <Field label="Contraseña" htmlFor="login-password">
                <div className="relative">
                  <span className="absolute inset-y-0 left-3 z-10 flex items-center text-text-muted pointer-events-none" aria-hidden="true" data-testid="login-password-lock">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </span>
                  <PasswordInput
                    id="login-password"
                    name="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="!pl-10 !text-base"
                    required
                  />
                </div>
              </Field>
              <Link
                href="/forgot-password"
                className="absolute right-0 -top-1 inline-flex min-h-6 items-center text-sm font-semibold text-primary hover:text-primary-hover"
              >
                ¿Olvidaste tu contraseña?
              </Link>
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger font-medium">
                {error}
              </p>
            )}
            
            <div className="flex flex-col gap-2">
              {challenge?.enabled && challenge.siteKey ? <TurnstileChallenge key={challengeAttempt}
                siteKey={challenge.siteKey} action="login" onToken={setChallengeToken} /> : null}
              {challenge?.enabled && !challenge.siteKey ? <p role="alert" className="text-sm text-danger">La verificación de seguridad no está configurada.</p> : null}
              <Button type="submit" size="lg" className="w-full font-medium text-[15px] !h-11 tablet:!h-12 tablet:landscape:short:!h-11" loading={submitting}
                disabled={!canSubmit}>
                Entrar
              </Button>
            </div>

            {googleEnabled && (
              <>
                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-border"></div>
                  <span className="mx-4 text-xs font-medium text-text-muted">O</span>
                  <div className="flex-grow border-t border-border"></div>
                </div>
                <a
                  href="/api/auth/google/start?intent=login"
                  onClick={(event) => {
                    event.preventDefault();
                    // OAuth requiere una navegación completa fuera de la aplicación.
                    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                    window.location.href =
                      `/api/auth/google/start?intent=login&returnTo=${encodeURIComponent(new URL(window.location.href).searchParams.get('reauth') === '1' ? `/login?reauth=1&next=${encodeURIComponent(safeReturnPath())}` : safeReturnPath())}`;
                  }}
                  className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-full border border-[#747775] bg-white px-3 text-[15px] font-medium text-[#1F1F1F] transition-colors hover:bg-gray-50 tablet:h-12 tablet:landscape:short:h-11"
                >
                  <GoogleIcon />
                  <span>Iniciar sesión con Google</span>
                </a>
              </>
            )}
          </form>
          <div className="mt-1 text-center">
            <Link
              href="/demo"
              prefetch={false}
              className="inline-flex min-h-8 items-center text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover tablet:min-h-11 tablet:landscape:short:min-h-8"
            >
              Ver demostración
            </Link>
          </div>
        </div>
        <footer className="max-w-md mx-auto [&_a]:min-h-8 tablet:mt-2 tablet:landscape:col-start-2 tablet:landscape:row-start-5 tablet:landscape:mt-0 tablet:landscape:py-2 tablet:landscape:short:py-0">
          <LegalLinks />
        </footer>
      </div>
    </main>
  );
}
