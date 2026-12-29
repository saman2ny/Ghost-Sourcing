-- ============================================================================
-- Migration 038: Enrich department (Domain) and skills on imported_hiring_posts
-- Idempotent for PostgreSQL 16.
-- ============================================================================

-- 1. Backfill department (Domain) where NULL from title/summary
UPDATE imported_hiring_posts
SET department = CASE
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(machine learning|ai engineer|genai|llm|data scientist|data engineer|analytics|bi developer|power bi|tableau)' THEN 'Data & AI'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(devops|sre|cloud|kubernetes|terraform|infrastructure|platform engineer|aws|azure|gcp)' THEN 'DevOps & Cloud'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(qa |quality assurance|test engineer|automation test|sdet|selenium|playwright|cybersecurity|infosec|security engineer)' THEN 'QA & Security'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(product manager|product owner|ui/ux|ux designer|ui designer|figma|business analyst)' THEN 'Product & Design'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(hr |human resource|recruiter|talent acquisition|hrbp|payroll)' THEN 'HR & Recruiting'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(finance|accountant|chartered accountant|audit|tax|banking|treasury|operations|supply chain|procurement)' THEN 'Finance & Operations'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(sales|business development|account executive|marketing|seo|growth|customer success|bpo|support)' THEN 'Sales & Marketing'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(sap |erp|oracle|salesforce|servicenow|workday)' THEN 'ERP & Enterprise'
  WHEN lower(title || ' ' || coalesce(summary_text, '')) ~ '(healthcare|pharma|clinical|medical|mechanical|electrical|civil|embedded)' THEN 'Healthcare & Core'
  ELSE 'Engineering'
END
WHERE department IS NULL;

-- 2. Backfill skills array where empty by matching real technical/domain terms present in title + summary_text
UPDATE imported_hiring_posts p
SET skills = sub.extracted_skills
FROM (
  SELECT
    id,
    coalesce(
      (
        SELECT jsonb_agg(skill ORDER BY skill)
        FROM (
          SELECT s AS skill
          FROM unnest(ARRAY[
            'Python','Java','JavaScript','TypeScript','React','Angular','Node.js','Go','C#','.NET','C++','SQL','PostgreSQL','MySQL','MongoDB','Redis',
            'AWS','Azure','GCP','Docker','Kubernetes','Terraform','Linux','CI/CD','Jenkins','DevOps','Spark','Airflow','Kafka','Snowflake','Power BI','Tableau',
            'SAP','Salesforce','ServiceNow','Selenium','Playwright','Cybersecurity','Figma','Excel','Accounting','Recruiting','HR','Sales','Marketing','Operations'
          ]) AS s
          WHERE lower(p2.title || ' ' || coalesce(p2.summary_text, '')) ~ ('\m' || regexp_replace(lower(s), '([.+*?^$()[\]{}|\\])', '\\\1', 'g') || '\M')
          LIMIT 8
        ) matched
      ),
      '[]'::jsonb
    ) AS extracted_skills
  FROM imported_hiring_posts p2
  WHERE jsonb_array_length(coalesce(p2.skills, '[]'::jsonb)) = 0
) sub
WHERE p.id = sub.id
  AND jsonb_array_length(sub.extracted_skills) > 0;
