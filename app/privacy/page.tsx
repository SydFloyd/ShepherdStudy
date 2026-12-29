export default function PrivacyPage() {
  return (
    <section className="card legalPage">
      <h1>Privacy Policy</h1>
      <p className="muted">Updated December 29, 2026</p>

      <h2>Reading and browser storage</h2>
      <p>
        You can use every tool on shepstudy.org without an account or payment.
        Your browser can remember reading preferences, language filters,
        bookmarks, your last passage, and recent jumps. Clear site data in your
        browser to remove these items. Links may include passage references,
        translation choices, searches, or a question used to open Study.
        These may appear in browser history or in links you share.
      </p>

      <h2>Study and AI assistance</h2>
      <p>
        Study keeps the current conversation in the page. Starting a new study
        or reloading clears it. ShepherdStudy does not save conversations in
        its database. For each answer, we send your question, selected references,
        relevant prior turns, and any suggested Scripture passages to the
        configured AI service. Word Lens can send verse text and language data
        for analysis. Avoid including sensitive information in your questions.
      </p>
      <p>
        Inference may run on a self-hosted server or with an external provider.
        OpenRouter ZDR mode requires endpoints with zero retention and no training
        on requests. Other deployments depend on the operator&apos;s settings and
        provider agreements. Retention policies and legal exceptions may vary.
      </p>

      <h2>Usage and service operations</h2>
      <p>
        We use an identifier derived from your IP address to apply shared limits
        and measure usage. Records can include the feature, action, time, page,
        and referring site and path. Usage records exclude Study questions and
        answers. We use operational logs and security reports to diagnose problems
        and limit abuse. We do not sell personal data.
      </p>
      <p>
        Cloudflare and Neon provide hosting and database services. The Digital
        Bible Society and Crossway receive requests for selected Scripture
        editions and passages. We cache Scripture and Word Lens results to reduce
        repeated requests. If enabled, analytics tools and Sentry error reporting
        may process visit or diagnostic information. Infrastructure providers
        retain logs according to their policies and operational needs.
      </p>

      <h2>Contact</h2>
      <p>
        For privacy questions or requests about data, including data from earlier
        versions of ShepherdStudy, email{" "}
        <a href="mailto:contact@shepstudy.org">contact@shepstudy.org</a>.
      </p>
    </section>
  );
}
