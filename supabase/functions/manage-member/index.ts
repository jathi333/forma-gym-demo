import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const url = Deno.env.get('SUPABASE_URL') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const authorization = request.headers.get('Authorization') || '';
  const callerClient = createClient(url, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: identity, error: identityError } = await callerClient.auth.getUser();
  if (identityError || !identity.user) return response({ error: 'Authentication is required.' }, 401);

  const { data: caller } = await callerClient
    .from('members')
    .select('id, role, is_active')
    .eq('auth_user_id', identity.user.id)
    .maybeSingle();
  if (!caller || caller.role !== 'admin' || !caller.is_active) {
    return response({ error: 'Only active administrators can manage login accounts.' }, 403);
  }

  const body = await request.json();
  const action = body.action;
  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  if (action === 'create') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const fullName = String(body.fullName || '').trim();
    if (!email || password.length < 8 || !fullName) {
      return response({ error: 'Name, email, and a password of at least 8 characters are required.' }, 400);
    }
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: fullName }
    });
    if (createError || !created.user) return response({ error: createError?.message || 'Could not create the account.' }, 400);
    const { error: profileError } = await admin.from('members').update({
      full_name: fullName,
      email,
      phone: String(body.phone || ''),
      age: body.age || null,
      gender: String(body.gender || ''),
      branch_id: body.branchId || null,
      joining_date: body.joiningDate,
      membership_start: body.membershipStart || null,
      membership_expiry: body.membershipExpiry || null,
      membership_plan: String(body.membershipPlan || 'Monthly'),
      payment_status: body.paymentStatus || 'pending',
      profile_notes: String(body.profileNotes || ''),
      is_active: true,
      role: 'member'
    }).eq('auth_user_id', created.user.id);
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return response({ error: profileError.message }, 400);
    }
    return response({ memberId: created.user.id });
  }

  if (action === 'provision') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!body.memberId || !email || password.length < 8) {
      return response({ error: 'Member, email, and an 8-character password are required.' }, 400);
    }
    const { data: existing } = await admin.from('members').select('full_name, auth_user_id').eq('id', body.memberId).maybeSingle();
    if (!existing || existing.auth_user_id) return response({ error: 'This member cannot be provisioned.' }, 400);
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: existing.full_name }
    });
    if (error || !created.user) return response({ error: error?.message || 'Could not create the account.' }, 400);
    return response({ memberId: body.memberId });
  }

  if (action === 'deactivate' || action === 'activate') {
    const active = action === 'activate';
    const { data: member, error } = await admin.from('members')
      .update({ is_active: active })
      .eq('id', body.memberId)
      .select('auth_user_id')
      .single();
    if (error) return response({ error: error.message }, 400);
    if (member.auth_user_id) {
      const { error: userError } = await admin.auth.admin.updateUserById(member.auth_user_id, { ban_duration: active ? 'none' : '876000h' });
      if (userError) return response({ error: userError.message }, 400);
    }
    return response({ ok: true });
  }

  return response({ error: 'Unsupported member-management action.' }, 400);
});
