import { SupabaseClient } from '@supabase/supabase-js';
import { InstituteRow } from './supabase';

export async function assertInstituteCanCreateCandidate(
  supabase: SupabaseClient,
  instituteId: string
): Promise<InstituteRow> {
  const { data, error } = await supabase
    .from('institutes')
    .select('*')
    .eq('id', instituteId)
    .single();

  if (error || !data) {
    throw new Error('Institute not found');
  }

  const institute = data as InstituteRow;
  if (institute.status !== 'ACTIVE') {
    throw new Error(`Institute is ${institute.status}`);
  }
  if (institute.candidates_created_count >= institute.max_candidates) {
    throw new Error(
      `Candidate quota exhausted (${institute.candidates_created_count}/${institute.max_candidates})`
    );
  }
  return institute;
}

export async function assertInstituteHasTokens(
  supabase: SupabaseClient,
  instituteId: string
): Promise<void> {
  const { data, error } = await supabase
    .from('institutes')
    .select('tokens_used, token_limit, status')
    .eq('id', instituteId)
    .single();

  if (error || !data) throw new Error('Institute not found');
  if (data.status !== 'ACTIVE') throw new Error(`Institute is ${data.status}`);
  if (Number(data.tokens_used) >= Number(data.token_limit)) {
    throw new Error(`Institute token quota exhausted (${data.tokens_used}/${data.token_limit})`);
  }
}
