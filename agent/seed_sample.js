'use strict';

/**
 * One-off helper to seed DREAM PLACERS ACADEMY + 1 encrypted sample candidate
 * using DB_ENCRYPTION_SECRET from .env and agent/templates/base_cv.html.
 */

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { createClient } = require('@supabase/supabase-js');

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

async function main() {
  const { data: list, error: instErr } = await supabase
    .from('institutes')
    .select('id, name')
    .eq('name', 'DREAM PLACERS ACADEMY')
    .limit(1);

  if (instErr) throw instErr;

  let instId = list && list[0] && list[0].id;
  if (!instId) {
    const { data: created, error: createErr } = await supabase
      .from('institutes')
      .insert({
        name: 'DREAM PLACERS ACADEMY',
        admin_email: 'admin@dreamplacers.in',
        plan_tier: 'ACTIVE',
        daily_candidate_limit: 20,
      })
      .select('id')
      .single();

    if (createErr) throw createErr;
    instId = created.id;
  }

  const baseCvHtml = fs.readFileSync(path.resolve(__dirname, 'templates/base_cv.html'), 'utf8');

  const { data: candidateId, error } = await supabase.rpc('upsert_candidate_encrypted', {
    p_institute_id: instId,
    p_full_name: 'Aarav Sharma',
    p_email: 'aarav.sharma@dreamplacers.in',
    p_naukri_email: 'aarav.naukri@gmail.com',
    p_naukri_password: 'SampleNaukriPass@123',
    p_storage_state: null,
    p_approved_keywords: ['Node.js', 'React', 'PostgreSQL', 'JavaScript', 'Express.js', 'REST API'],
    p_base_cv_html: baseCvHtml,
    p_notice_period: 'Immediate',
    p_expected_ctc: '6 LPA',
    p_current_location: 'Bengaluru',
    p_total_experience: '1 Year',
    p_secret: process.env.DB_ENCRYPTION_SECRET,
  });

  if (error) throw error;
  console.log(`Seeded DREAM PLACERS ACADEMY (${instId}) and candidate (${candidateId}) successfully.`);
}

main().catch((err) => {
  console.error('Seed failed:', err.message || err);
  process.exit(1);
});
