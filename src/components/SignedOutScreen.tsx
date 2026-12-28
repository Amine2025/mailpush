import { CheckCheck, Clock, FileCheck2, Link2, Mail, ShieldCheck } from 'lucide-react';
import { BrandLogo, DoubleCheckIcon } from './BrandMark';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutScreen({ onSignIn, isSigningIn, notice }: SignedOutScreenProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
          <a href="#top" className="whitespace-nowrap shrink-0" aria-label="MailPulse Accueil">
            <BrandLogo />
          </a>

          <nav className="hidden items-center gap-7 text-sm font-medium text-slate-600 md:flex" aria-label="Navigation principale">
            <a href="#suivi" className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900">
              Suivi en direct
            </a>
            <a href="#fonctionnalites" className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900">
              Fonctionnalités
            </a>
            <a href="#campagnes" className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900">
              Campagnes
            </a>
            <a href="#securite" className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-900">
              Confidentialité
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {isSigningIn ? 'Connexion...' : 'Connecter Gmail'}
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section id="suivi" className="mx-auto max-w-7xl px-6 py-16 lg:py-24">
          <div className="grid items-stretch gap-12 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-7">
              <p className="text-sm font-medium text-emerald-700">
                Suivi Gmail actif · Pixel temps réel · Rappels de relance
              </p>

              <h1
                className="mt-4 max-w-2xl text-4xl font-bold leading-[1.15] tracking-[-0.015em] text-slate-900 sm:text-5xl"
                style={{ textWrap: 'balance' }}
              >
                Sachez exactement quand vos e&#8209;mails Gmail sont ouverts et cliqués.
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600">
                Connectez votre compte Gmail pour envoyer de vrais e&#8209;mails suivis avec double-coche
                en temps réel, mesurer les clics sur vos liens et documents, détecter les réponses
                et automatiser vos relances — sans aucune donnée factice.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="gsi-material-button"
                >
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    width="20"
                    height="20"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                  <span>
                    {isSigningIn ? 'Connexion à Google en cours...' : 'Se connecter avec Google'}
                  </span>
                </button>
              </div>

              {notice && (
                <div
                  role="alert"
                  className="mt-4 max-w-xl rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
                >
                  {notice}
                </div>
              )}

              <p className="mt-5 text-xs leading-relaxed text-slate-500">
                Autorisations demandées : envoi d&apos;e&#8209;mails via Gmail et lecture des fils envoyés
                pour détecter les réponses. Aucun e&#8209;mail n&apos;est envoyé sans votre confirmation
                explicite.
              </p>
            </div>

            {/* Right Architectural Panel: Real Active Tracking Mechanisms */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-7 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2.5">
                    <DoubleCheckIcon opened size={20} />
                    <h2 className="text-sm font-semibold tracking-normal text-slate-900">
                      Ce que débloque votre connexion Gmail
                    </h2>
                  </div>
                </div>

                <div className="mt-6 space-y-5">
                  <div className="flex items-start gap-3.5">
                    <Mail className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold tracking-normal text-slate-900">
                        Envoi réel et pixel invisible 1×1
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        Chaque e&#8209;mail part depuis votre adresse Gmail avec un pixel hébergé sur ce
                        serveur pour enregistrer l&apos;heure, l&apos;appareil et le nombre
                        d&apos;ouvertures en direct.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5">
                    <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold tracking-normal text-slate-900">
                        Suivi des clics et des documents partagés
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        Les liens insérés dans vos messages et vos fichiers partagés sont mesurés
                        individuellement avec redirection instantanée.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5">
                    <Clock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold tracking-normal text-slate-900">
                        Rappels de suivi et détection de réponses
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        Identifiez les messages non ouverts après 24 h ou sans réponse après 72 h,
                        et relancez directement dans le même fil Gmail.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5">
                    <CheckCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold tracking-normal text-slate-900">
                        Campagnes Mail Merge, Modèles et CRM
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        Importez un CSV avec variables personnalisées, réutilisez vos modèles et
                        suivez l&apos;engagement de chaque contact.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 border-t border-slate-100 pt-4 text-xs text-slate-500">
                Stockage persistant · Alertes en temps réel · Connexion Gmail directe
              </div>
            </div>
          </div>
        </section>

        {/* Mechanism-to-Outcome Strip */}
        <section id="fonctionnalites" className="border-t border-slate-200 bg-white py-16">
          <div className="mx-auto max-w-7xl px-6">
            <h2 className="text-2xl font-bold tracking-normal text-slate-900">
              Conçu pour un suivi commercial et opérationnel actif
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Toutes les briques essentielles inspirées de Mailtrack et Mailsuite, connectées en
              direct à votre boîte Gmail.
            </p>

            <div className="mt-10 grid gap-8 md:grid-cols-3">
              <div className="border-t border-slate-200 pt-5">
                <p className="font-mono text-xs font-medium text-slate-400">01</p>
                <h3 className="mt-2 text-base font-bold text-slate-900">
                  Double-coche temps réel
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Dès qu&apos;un destinataire ouvre votre message, la coche passe au vert et une
                  alerte temps réel apparaît avec l&apos;horodatage exact.
                </p>
              </div>

              <div id="campagnes" className="border-t border-slate-200 pt-5">
                <p className="font-mono text-xs font-medium text-slate-400">02</p>
                <h3 className="mt-2 text-base font-bold text-slate-900">
                  Prospection CSV et modèles
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Envoyez jusqu&apos;à 50 e-mails individuels personnalisés par campagne via Gmail,
                  avec vérification anti-spam avant l&apos;envoi.
                </p>
              </div>

              <div id="securite" className="border-t border-slate-200 pt-5">
                <p className="font-mono text-xs font-medium text-slate-400">03</p>
                <h3 className="mt-2 text-base font-bold text-slate-900">
                  Confidentialité et contrôle
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Votre jeton d&apos;accès reste en mémoire, vos données sont cloisonnées par compte
                  et chaque envoi Gmail demande une confirmation explicite.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Quiet Security & Permissions Footer */}
        <footer className="border-t border-slate-200 bg-slate-50 py-8">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-6 text-xs text-slate-500 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span>MailPulse — Suite active de suivi d&apos;e-mails pour Gmail</span>
            </div>
            <div className="flex items-center gap-5">
              <span className="inline-flex items-center gap-1.5">
                <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                Envoi réel Gmail API
              </span>
              <span>© {new Date().getFullYear()} MailPulse</span>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
