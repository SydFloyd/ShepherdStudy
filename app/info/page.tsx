import Link from "next/link";

import { CROSS_REFERENCE_ATTRIBUTION } from "@/lib/cross-references-contract";

export default function InfoPage() {
  return (
    <section className="grid infoPageGrid">
      <article className="card infoHeroCard">
        <h1>ShepherdStudy</h1>
        <p>
          Our mission is to make faithful, accessible, and meaningful study of
          God&apos;s Word available to anyone by combining trustworthy Scripture
          data with thoughtful AI assistance. ShepherdStudy keeps a small local
          Scripture library for dependable access and original-language study,
          while its wider multilingual catalog is provided dynamically by the
          Digital Bible Society.
        </p>
      </article>

      <article className="card">
        <h2>Privacy-First AI Assistance</h2>
        <p>
          Scripture is primary; AI offers fallible study suggestions that should
          be weighed against the biblical text with prayer and the help of your
          local church. It never replaces Scripture, pastors, or Christian
          community.
        </p>
        <p>
          ShepherdStudy supports self-hosted inference and AI services with
          zero-data-retention and no-training policies. Its OpenRouter ZDR mode
          requires privacy-eligible endpoints and fails if none are available.
          Other services depend on verified provider agreements and settings;
          self-hosted servers require appropriate logging and retention controls.
          Legacy configurations do not automatically provide zero data retention.
        </p>
        <p>
          AI requests do not attach your account identity. Memorization
          suggestions use saved passage references, while written recall answers
          are scored without being sent to AI providers. Study prompts and
          relevant conversation context are sent for inference, so include only
          what you wish to share. See our <Link href="/privacy">privacy policy</Link>
          {" "}for details about saved history and third-party services.
        </p>
      </article>

      <article className="card infoFreeCard">
        <h2>Contact Us</h2>
        <p>
          We would love to hear your feedback. Please contact us at{" "}
          <a href="mailto:contact@shepstudy.com">contact@shepstudy.com</a>.
        </p>
      </article>

      <article className="card infoLicenseCard">
        <h2>Scripture Sources &amp; Licensing</h2>
        <p className="infoDbsThanks">
          We give thanks to God for the global Scripture resources made
          available through the{" "}
          <a href="https://dbs.org/" target="_blank" rel="noreferrer">
            Digital Bible Society
          </a>
          . Their multilingual catalog helps ShepherdStudy serve readers across
          languages and communities far beyond the reach of our small local
          Scripture library.
        </p>
        <p>
          We are deeply grateful to the Digital Bible Society and to the
          translators, ministries, publishers, and supporters whose faithful
          work helps make these editions available around the world. Most DBS
          editions in ShepherdStudy are retrieved from their service only when
          needed and cached carefully; the full DBS library is not copied into
          our database.
        </p>
        <p>
          Copyright and edition details are shown with Scripture text when they
          are supplied by the source. ShepherdStudy&apos;s local library contains
          WEB, KJV, and ASV editions sourced from{" "}
          <a href="https://ebible.org/" target="_blank" rel="noreferrer">
            eBible.org
          </a>
          {", together with these original-language resources:"}
        </p>
        <ul>
          <li>
            UHB (Hebrew Old Testament): unfoldingWord Hebrew Bible
          </li>
          <li>
            UGNT (Greek New Testament): unfoldingWord Greek New Testament
          </li>
          <li>
            License: CC BY-SA 4.0
          </li>
        </ul>
        <p>
          Classic cross-references draw primarily from the <cite>Treasury of Scripture Knowledge</cite>.
          ShepherdStudy keeps up to 20 positive-vote references per verse, ranked by votes.{" "}
          <a href={CROSS_REFERENCE_ATTRIBUTION.url}>OpenBible.info Cross-References</a>
          {" · "}<a href="https://creativecommons.org/licenses/by/4.0/">CC-BY 4.0</a>
        </p>
        <p>
          ESV Scripture text is retrieved on demand from Crossway&apos;s official
          service and kept only in a small, expiring shared cache. All
          ShepherdStudy features and ESV access are offered without charge.
          Scripture quotations marked &ldquo;ESV&rdquo; are from the{" "}
          <a href="https://www.esv.org/" target="_blank" rel="noreferrer">
            ESV&reg; Bible (The Holy Bible, English Standard Version&reg;)
          </a>
          , &copy; 2001 by Crossway, a publishing ministry of Good News
          Publishers. Used by permission. All rights reserved. The ESV text may
          not be quoted in any publication made available to the public by a
          Creative Commons license. The ESV may not be translated into any
          other language.
        </p>
        <p>
          Users may not copy or download more than 500 verses of the ESV Bible
          or more than one half of any book of the ESV Bible.
        </p>
        <p>
          <a href="https://api.esv.org/" target="_blank" rel="noreferrer">
            ESV API conditions of use
          </a>
          {" | "}
          <a
            href="https://www.crossway.org/permissions/"
            target="_blank"
            rel="noreferrer"
          >
            Crossway permissions
          </a>
        </p>
        <p>
          <a
            href="https://unfoldingword.org/for-translators/content"
            target="_blank"
            rel="noreferrer"
          >
            unfoldingWord source and license details
          </a>
        </p>
      </article>

      <article className="card infoSupportCard">
        <h2>How to Support Our Mission</h2>
        <p>
          The best way to support ShepherdStudy&apos;s mission is to let
          Scripture shape your life and the lives of those around you.
        </p>
        <ul className="infoSupportList">
          <li>
            <strong>Study and live out the Word.</strong> Return to Scripture
            regularly, pray for understanding, and put what you learn into
            practice.
            <span className="infoSupportVerse">
              &ldquo;Be doers of the word, and not hearers only.&rdquo; &mdash;
              James 1:22
            </span>
          </li>
          <li>
            <strong>Share the Word with friends.</strong> Encourage someone
            with Scripture, invite them to study with you, and make God&apos;s
            Word part of life together.
            <span className="infoSupportVerse">
              &ldquo;Let the word of Christ dwell in you richly ... teaching and
              admonishing one another.&rdquo; &mdash; Colossians 3:16
            </span>
          </li>
          <li>
            <strong>Help maintain ShepherdStudy.</strong> If this tool has
            served you and you would like to help cover the cost of keeping it
            available, you can make an optional{" "}
            <Link href="/donate">contribution toward its maintenance</Link>.
            <span className="infoSupportVerse">
              Give as you have decided in your heart, not reluctantly or under
              compulsion. &mdash; 2 Corinthians 9:7
            </span>
          </li>
        </ul>
      </article>

      <article className="card infoFeaturesCard">
        <h2>Features</h2>
        <h3>
          <Link href="/explore">Explore</Link>
        </h3>
        <p>
          Browse 14 regions, 70 neighborhoods, and 279 leaf clusters measured
          from EmbeddingGemma 2 vectors. Read representative WEB passages in
          context and follow bridges across the Knowledge Tree. Statistical
          labels and AI study suggestions are exploratory aids, never doctrinal
          authority. Topical study can draw on verified exemplar references
          while continuing to recommend passages throughout Scripture.
        </p>
        <h3>
          <Link href="/study">Study</Link>
        </h3>
        <p>
          Explore passages and receive context with recommendations for deeper
          study and practical application.
        </p>
        <h3>
          <Link href="/search">Search Scripture</Link>
        </h3>
        <p>
          Search WEB, KJV, and ASV by keyword or exact phrase, open Scripture
          references, and explore Strong&apos;s numbers. Filter by testament or
          book and follow each result back to its chapter. Search uses no AI.
        </p>
        <h3>
          <Link href="/word-analytics">Lexicon &amp; Concordance</Link>
        </h3>
        <p>
          Explore Strong&apos;s entries by number, Hebrew or Greek word,
          transliteration, or English meaning. Follow definitions, root links,
          grammar, and book counts back to readable WEB Scripture in context.
          These local lookups use no AI quota.
        </p>
        <h3>
          <Link href="/compare">Compare</Link>
        </h3>
        <p>
          Compare two translations with linked word differences, or read up to
          six editions in a verse-by-verse parallel view, including original
          Hebrew or Greek. Share a passage and its selected editions by URL.
        </p>
        <h3>
          <Link href="/word-lens">Interlinear</Link>
        </h3>
        <p>
          Analyze one verse at a time in original language with AI-assisted
          word-by-word transliteration, translation, and morphology support.
        </p>
        <h3>
          <Link href="/memorize">Memorize</Link>
        </h3>
        <p>
          Save a verse, contiguous passage, or whole chapter; practice recall
          with word-level feedback; and test both the text and its address.
        </p>
      </article>
    </section>
  );
}
