export default function PrivacyPage() {
  return (
    <section className="card legalPage">
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated: December 7, 2026</p>

      <h2>What We Collect</h2>
      <p>
        ShepherdStudy stores account details (email, display name, preferred Bible
        translation), study conversation history, saved memorization passages and
        attempt scores, short-lived hashed account-recovery tokens, and operational
        logs required to keep the service secure and reliable. Memorization answers
        are assessed in the request but are not retained after the score is saved.
      </p>

      <h2>How We Use Data</h2>
      <p>
        We use your data to provide study features, generate AI responses, monitor
        abuse, and improve product reliability. AI study requests include your
        prompt, selected passage references, and relevant conversation context.
        Original-language assistance uses verse text and language tokens. When
        you request memorization suggestions, saved passage references and your
        selected translation may be sent for inference. We do not attach your
        account email, display name, or account ID to AI requests, and written
        memorization recall answers are scored without being sent to AI providers.
        Details you choose to type into a study prompt are part of that request.
        We do not sell your personal or private spiritual data.
      </p>

      <h2>Third-Party Services</h2>
      <p>
        AI assistance uses a configurable inference service, supporting
        self-hosted models and providers with zero-data-retention and no-training
        policies. OpenRouter ZDR requests require endpoints with those policies;
        if no eligible endpoint is available, the request fails without relaxing
        the privacy requirements. Other providers require the administrator to
        verify their agreement and settings. Self-hosted inference also requires
        the operator to configure logging and retention appropriately. Legacy
        OpenAI configurations remain supported and do not automatically qualify
        for zero data retention. Provider policies and any legal exceptions apply;
        supporting ZDR does not establish that every deployment uses it.
      </p>
      <p>
        Postmark processes account emails.
        Stripe processes optional contributions and associated payment information;
        ShepherdStudy does not receive full card details. The Digital Bible Society
        provides many translated Scripture editions; ShepherdStudy requests the
        selected edition and chapter from its service without sending your account
        identity. Error monitoring is handled by Sentry. Hosting and database
        infrastructure may process data as required to operate the service.
      </p>

      <h2>Retention</h2>
      <p>
        Study history and memorization progress remain available until you delete
        them, request account deletion, or we remove data for legal/compliance
        reasons. Verification and password-reset links expire automatically.
        Operational logs are retained according to infrastructure defaults and
        security needs. Provider zero data retention concerns inference requests
        and responses; it does not delete the study history you save in
        ShepherdStudy.
      </p>

      <h2>Scripture and AI Assistance</h2>
      <p>
        Scripture remains primary. AI suggestions can be mistaken and are never
        inspired, doctrinally final, or a replacement for prayer, pastors, or
        faithful life in a local church.
      </p>

      <h2>Your Choices</h2>
      <p>
        You can stop using the service at any time. To request account or data
        deletion, contact the site administrator.
      </p>
    </section>
  );
}
