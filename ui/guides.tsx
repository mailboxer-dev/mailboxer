import type { GuidePageModel, GuideProvider, GuideServer } from "../src/guides";
import { Row } from "@/landing";
import { SiteFooter, SiteHeader } from "@/site";

const prose = "space-y-4 text-[17px] leading-7";
const list = "list-disc space-y-2 pl-5 text-[17px] leading-7 marker:text-ink-soft";
const steps = "list-decimal space-y-2 pl-5 text-[17px] leading-7 marker:font-semibold marker:text-ink-soft";
const link = "font-semibold underline underline-offset-2";

const TEXT = {
  en: {
    passwordTitle: "1. Get the password",
    appPassword: "This needs an app password, not your usual password.",
    accountPassword: "This uses your mailbox password.",
    officialHelp: (name: string) => `${name} help page`,
    officialHelpLead: "Official instructions:",
    connectTitle: "2. Add mailboxer to your agent",
    connectLead: "Add this address to your agent as a custom connector or remote MCP server:",
    clients: [
      ["Claude", "Settings, then Connectors. Add a custom connector and paste the address."],
      ["ChatGPT", "Settings, then Apps. Create a custom app and paste the address."],
      ["Codex, Claude Code and other MCP clients", "add a remote MCP server with this address."],
    ],
    signInTitle: "3. Sign in once",
    signIn: (name: string, host: string, dav: boolean) =>
      `Your agent opens a sign-in page at ${host}. Enter your ${name} address: mailboxer recognizes it and fills in the server settings for you. Paste the password, choose ${dav ? "mail, calendar, contacts, or all three" : "mail"}, and confirm.`,
    askTitle: "4. Ask your agent",
    examples: [
      "What needs my reply today? Summarize each thread in one line.",
      "Find the invoice from last month and give me the total.",
      "Draft a reply to Sam about Friday and show it to me before sending.",
    ],
    davExample: "List my meetings for next week and tell me which ones overlap.",
    settingsTitle: "Server settings",
    settingsLead: "mailboxer fills these in automatically. They are here in case you need to enter them by hand.",
    colon: ":",
    port: "port",
    security: { ssl: "SSL/TLS", starttls: "STARTTLS" },
    signInName: { address: "sign in with the full address", "local-part": "sign in with the part before the @" },
    notesTitle: "Good to know",
    dataTitle: "Your data",
    data: "Messages, events and contacts are read from your provider when your agent asks and passed straight back. mailboxer doesn't keep a copy, and your password is encrypted before it is stored. Remove the connector or revoke the password at any time to stop access.",
    privacy: "Privacy policy",
    othersTitle: "Other providers",
    otherLanguage: "Cette page en français",
    indexLead: "mailboxer works with any provider that offers IMAP. These guides cover the providers whose setup needs a specific step.",
    notListed: "Provider not listed? Enter your address on the sign-in page anyway: mailboxer looks up the server settings and asks only for what it can't find. The",
    notListedLink: "documentation",
    notListedEnd: "covers the rest.",
    indexTitle: "Guides",
  },
  fr: {
    passwordTitle: "1. Préparez le mot de passe",
    appPassword: "Il faut un mot de passe d'application, pas votre mot de passe habituel.",
    accountPassword: "On utilise le mot de passe de votre messagerie.",
    officialHelp: (name: string) => `aide ${name}`,
    officialHelpLead: "Instructions officielles :",
    connectTitle: "2. Ajoutez mailboxer à votre agent",
    connectLead: "Ajoutez cette adresse à votre agent comme connecteur personnalisé ou serveur MCP distant :",
    clients: [
      ["Claude", "Réglages, puis Connecteurs. Ajoutez un connecteur personnalisé et collez l'adresse."],
      ["ChatGPT", "Réglages, puis Apps. Créez une app personnalisée et collez l'adresse."],
      ["Codex, Claude Code et autres clients MCP", "ajoutez un serveur MCP distant avec cette adresse."],
    ],
    signInTitle: "3. Connectez-vous une fois",
    signIn: (name: string, host: string, dav: boolean) =>
      `Votre agent ouvre une page de connexion sur ${host}. Saisissez votre adresse ${name} : mailboxer la reconnaît et remplit les réglages des serveurs pour vous. Collez le mot de passe, choisissez ${dav ? "le mail, l'agenda, les contacts, ou les trois" : "le mail"}, puis validez.`,
    askTitle: "4. Demandez à votre agent",
    examples: [
      "À quels mails dois-je répondre aujourd'hui ? Résume chaque fil en une ligne.",
      "Retrouve la facture du mois dernier et donne-moi le montant.",
      "Prépare une réponse à Sam pour vendredi et montre-la-moi avant de l'envoyer.",
    ],
    davExample: "Liste mes rendez-vous de la semaine prochaine et dis-moi lesquels se chevauchent.",
    settingsTitle: "Réglages des serveurs",
    settingsLead: "mailboxer les remplit automatiquement. Ils sont là au cas où vous auriez à les saisir vous-même.",
    // French puts a (non-breaking) space before a colon.
    colon: "\u00a0:",
    port: "port",
    security: { ssl: "SSL/TLS", starttls: "STARTTLS" },
    signInName: { address: "identifiant : l'adresse complète", "local-part": "identifiant : la partie avant le @" },
    notesTitle: "Bon à savoir",
    dataTitle: "Vos données",
    data: "Les mails, événements et contacts sont lus chez votre fournisseur quand votre agent les demande, puis renvoyés tels quels. mailboxer n'en garde aucune copie, et votre mot de passe est chiffré avant d'être enregistré. Retirez le connecteur ou révoquez le mot de passe à tout moment pour couper l'accès.",
    privacy: "Politique de confidentialité (en anglais)",
    othersTitle: "Autres fournisseurs",
    otherLanguage: "This page in English",
    indexLead: "mailboxer fonctionne avec tout fournisseur qui propose l'IMAP. Ces guides couvrent ceux qui demandent une étape particulière.",
    notListed: "Votre fournisseur n'est pas dans la liste ? Saisissez quand même votre adresse sur la page de connexion : mailboxer cherche les réglages et ne vous demande que ce qu'il ne trouve pas. La",
    notListedLink: "documentation (en anglais)",
    notListedEnd: "couvre le reste.",
    indexTitle: "Guides",
  },
} as const;

function ServerRow({ server, text }: { server: GuideServer; text: (typeof TEXT)[keyof typeof TEXT] }) {
  const details = [
    server.port ? `${text.port} ${server.port}` : undefined,
    server.security ? text.security[server.security] : undefined,
    server.signIn ? text.signInName[server.signIn] : undefined,
  ].filter(Boolean).join(", ");
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[6rem_1fr] sm:gap-4">
      <dt className="text-[15px] leading-7 font-semibold">{server.service}</dt>
      <dd className="text-[15px] leading-6">
        <span className="font-mono [overflow-wrap:anywhere]">{server.host}</span>
        {details ? <span className="block text-ink-soft">{details}</span> : null}
      </dd>
    </div>
  );
}

function ProviderSteps({ page, provider, host }: { page: GuidePageModel; provider: GuideProvider; host: string }) {
  const text = TEXT[page.lang];
  const examples = provider.davPreset ? [text.examples[0], text.davExample, text.examples[2]] : text.examples;
  return (
    <>
      <Row id="password" title={text.passwordTitle}>
        <div className={prose}>
          <p>{provider.passwordKind === "app-password" ? text.appPassword : text.accountPassword}</p>
          <ol className={steps}>
            {provider.passwordSteps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <p className="text-[15px] leading-6 text-ink-soft">
            {text.officialHelpLead} <a href={provider.helpUrl} target="_blank" rel="noreferrer" className={link}>{text.officialHelp(provider.name)}</a>.
          </p>
        </div>
      </Row>

      <Row id="connect" title={text.connectTitle}>
        <div className={prose}>
          <p>{text.connectLead}</p>
          <p className="tape px-4 py-3 font-mono text-[16px] leading-6 break-words select-all">{page.mcpUrl}</p>
          <ul className={list}>
            {text.clients.map(([client, how]) => (
              <li key={client}><span className="font-semibold">{client}{text.colon}</span> {how}</li>
            ))}
          </ul>
        </div>
      </Row>

      <Row id="sign-in" title={text.signInTitle}>
        <p className="text-[17px] leading-7">{text.signIn(provider.name, host, provider.davPreset)}</p>
      </Row>

      <Row id="ask" title={text.askTitle}>
        <ul className="flex flex-col items-start gap-3">
          {examples.map((example) => (
            <li key={example} className="tape px-4 py-2 font-mono text-[16px] leading-6">{example}</li>
          ))}
        </ul>
      </Row>

      <Row id="settings" title={text.settingsTitle}>
        <p className="text-[17px] leading-7">{text.settingsLead}</p>
        <dl className="mt-4 divide-y divide-dashed divide-ink/40 border-y border-dashed border-ink/40">
          {provider.servers.map((server) => <ServerRow key={server.service} server={server} text={text} />)}
        </dl>
      </Row>

      {provider.notes.length ? (
        <Row id="notes" title={text.notesTitle}>
          <ul className={list}>
            {provider.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </Row>
      ) : null}

      <Row id="data" title={text.dataTitle}>
        <p className="text-[17px] leading-7">
          {text.data} <a href="/privacy" className={link}>{text.privacy}</a>.
        </p>
      </Row>
    </>
  );
}

function GuideList({ page, exclude }: { page: GuidePageModel; exclude?: string }) {
  return (
    <ul className="grid gap-x-8 gap-y-2 text-[17px] leading-7 sm:grid-cols-2">
      {page.guides.filter((guide) => guide.path !== exclude).map((guide) => (
        <li key={guide.path}><a href={guide.path} className={link}>{guide.name}</a></li>
      ))}
    </ul>
  );
}

export function GuidePage({ page }: { page: GuidePageModel }) {
  const host = new URL(page.origin).host;
  const text = TEXT[page.lang];
  const provider = page.provider;
  return (
    <div className="min-h-screen overflow-x-clip">
      <div className="mx-auto w-full max-w-[66rem] px-4 sm:px-8">
        <SiteHeader lang={page.lang} />
        <main>
          <div className="pt-6 pb-12 sm:pt-10 sm:pb-16">
            <h1 className="max-w-[40rem] text-[2rem] leading-[1.1] font-bold tracking-[-0.025em] text-balance sm:text-[2.375rem]">{page.title}</h1>
            <p className="mt-4 max-w-[40rem] text-[19px] leading-8 text-ink-soft">{provider ? provider.intro : page.description}</p>
            {page.alternate ? (
              <p className="mt-4 text-[15px]">
                <a href={page.alternate.path} hrefLang={page.alternate.lang} lang={page.alternate.lang} className={link}>{text.otherLanguage}</a>
              </p>
            ) : null}
          </div>
          {provider ? (
            <>
              <ProviderSteps page={page} provider={provider} host={host} />
              <Row id="providers" title={text.othersTitle}>
                <GuideList page={page} exclude={page.path} />
              </Row>
            </>
          ) : (
            <Row id="providers" title={text.indexTitle}>
              <div className="space-y-6">
                <p className="text-[17px] leading-7">{text.indexLead}</p>
                <GuideList page={page} />
                <p className="text-[15px] leading-6 text-ink-soft">
                  {text.notListed} <a href="/docs" className={link}>{text.notListedLink}</a> {text.notListedEnd}
                </p>
              </div>
            </Row>
          )}
        </main>
        <SiteFooter host={host} lang={page.lang} />
      </div>
    </div>
  );
}
