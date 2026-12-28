import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ALL_FAQS, FAQ_CATEGORIES } from '../../shared/faqData';

export default function FaqMfe() {
  const [category, setCategory] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(ALL_FAQS[0]?.q || null);

  useEffect(() => {
    document.title = 'FAQ — Everything About JobScout';
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_FAQS.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.q.toLowerCase().includes(q) ||
        item.a.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <>
      <section className="hero">
        <span className="eyebrow eyebrow-dash">Complete Knowledge Base &middot; {ALL_FAQS.length} Answers</span>
        <h1>Everything you need to know about <span>JobScout</span></h1>
        <p>
          Clear, transparent answers covering Training Institutes, Employer Hiring &amp; Branded Career Portals, Strict L1 Domain Screening, Candidates, Pricing, Security, and MCP/API integrations.
        </p>

        <div style={{ maxWidth: 560, margin: '0 auto 20px' }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any topic (e.g. L1 screening, Naukri 3/3 limit, Employer careers, pricing, Argon2id)..."
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          {FAQ_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`btn${category === cat ? ' btn-primary' : ''}`}
              style={{ padding: '7px 14px', fontSize: 12.5 }}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </section>

      <section className="section" style={{ paddingTop: 12 }}>
        <div className="glass-card" style={{ maxWidth: 920, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <span className="pill pill-blue">{category}</span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Showing {filtered.length} of {ALL_FAQS.length} questions
            </span>
          </div>

          {filtered.length === 0 ? (
            <div className="anim-panel" style={{ padding: '28px 0', textAlign: 'center', color: 'var(--ink-muted)' }}>
              No matching questions found. Try clearing your search or selecting <strong>All</strong>.
            </div>
          ) : (
            <div key={category} className="anim-panel">
              {filtered.map((item) => {
                const isOpen = openKey === item.q;
                return (
                  <div key={item.q} className={`faq-item${isOpen ? ' open' : ''}`}>
                    <button
                      type="button"
                      className="faq-q"
                      onClick={() => setOpenKey(isOpen ? null : item.q)}
                      aria-expanded={isOpen}
                    >
                      <span>
                        <span className="pill" style={{ marginRight: 10, fontSize: 9.5 }}>{item.category}</span>
                        {item.q}
                      </span>
                      <span className="faq-plus" aria-hidden="true">+</span>
                    </button>
                    <div className="faq-body">
                      <div className="faq-body-inner">
                        <p className="faq-a">{item.a}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ maxWidth: 920, margin: '0 auto', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <h3 className="card-title" style={{ marginTop: 0 }}>Still have a specific workflow or security question?</h3>
            <p className="card-desc" style={{ marginBottom: 0 }}>
              Book a 20-minute live walkthrough and we’ll test your exact hiring or institute placement flow live.
            </p>
          </div>
          <Link to="/enquiry?interest=Book+Live+Demo" className="btn btn-primary">
            Schedule 20-Min Live Demo &rarr;
          </Link>
        </div>
      </section>
    </>
  );
}
