'use strict';

/**
 * Seeds 3 demo logins (FATHER_ADMIN, INSTITUTE_ADMIN, INDIVIDUAL_USER)
 * into Supabase so you can test all 3 Glassmorphism dashboards immediately.
 */

const {
  loadEnv,
  createSupabaseAdmin,
  hashPassword,
} = require('../packages/shared-core/dist');

async function main() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);

  // 1. Father Admin (matches FATHER_ADMIN_EMAIL / FATHER_ADMIN_PASS from .env)
  const fatherEmail = env.FATHER_ADMIN_EMAIL.toLowerCase();
  const fatherHash = await hashPassword(env.FATHER_ADMIN_PASS);
  await supabase.from('platform_users').upsert(
    {
      email: fatherEmail,
      password_hash: fatherHash,
      role: 'FATHER_ADMIN',
      must_reset_password: false,
      is_active: true,
      is_login_revoked: false,
    },
    { onConflict: 'email' }
  );

  // 2. Demo Institute + Institute Admin
  const instEmail = 'institute@dreamplacers.in';
  const instPass = 'Institute@123';

  let { data: inst } = await supabase
    .from('institutes')
    .select('id')
    .eq('admin_email', instEmail)
    .limit(1)
    .maybeSingle();

  if (!inst) {
    const { data: createdInst, error: instErr } = await supabase
      .from('institutes')
      .insert({
        name: 'DREAM PLACERS ACADEMY',
        admin_email: instEmail,
        status: 'ACTIVE',
        granted_modules: ['naukri', 'indeed', 'global'],
        granted_regions: ['India', 'Bengaluru', 'Chennai'],
        max_candidates: 25,
        token_limit: 1000000,
      })
      .select('id')
      .single();
    if (instErr) throw instErr;
    inst = createdInst;
  }

  await supabase.from('platform_users').upsert(
    {
      email: instEmail,
      password_hash: await hashPassword(instPass),
      role: 'INSTITUTE_ADMIN',
      institute_id: inst.id,
      must_reset_password: false,
      is_active: true,
      is_login_revoked: false,
    },
    { onConflict: 'email' }
  );

  // 3. Demo Individual Candidate + Individual User
  const indEmail = 'sam.antony@autoshortlist.local';
  const indPass = 'Individual@123';

  let { data: cand } = await supabase
    .from('candidates')
    .select('id')
    .eq('email', indEmail)
    .limit(1)
    .maybeSingle();

  if (!cand) {
    const { data: createdCand, error: candErr } = await supabase
      .from('candidates')
      .insert({
        tenant_type: 'INDIVIDUAL',
        institute_id: null,
        locked_full_name: 'Sam Antony',
        email: indEmail,
        current_location: 'Bengaluru',
        granted_modules: ['naukri', 'indeed', 'global'],
        target_regions: ['India', 'Bengaluru'],
        target_roles: ['Node.js Developer', 'Full Stack Engineer'],
        approved_keywords: ['Node.js', 'TypeScript', 'React', 'PostgreSQL', 'Express'],
        status: 'ACTIVE',
      })
      .select('id')
      .single();
    if (candErr) throw candErr;
    cand = createdCand;
  }

  await supabase.from('platform_users').upsert(
    {
      email: indEmail,
      password_hash: await hashPassword(indPass),
      role: 'INDIVIDUAL_USER',
      candidate_id: cand.id,
      must_reset_password: false,
      is_active: true,
      is_login_revoked: false,
    },
    { onConflict: 'email' }
  );

  console.log('Seeded 3 demo logins successfully:');
  console.log(`- FATHER_ADMIN:    ${fatherEmail} / ${env.FATHER_ADMIN_PASS}`);
  console.log(`- INSTITUTE_ADMIN: ${instEmail} / ${instPass}`);
  console.log(`- INDIVIDUAL_USER: ${indEmail} / ${indPass}`);
}

main().catch((err) => {
  console.error('Seed failed:', err.message || err);
  process.exit(1);
});
