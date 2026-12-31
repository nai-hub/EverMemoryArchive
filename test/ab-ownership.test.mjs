import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {constants as sql} from 'node:sqlite';
import {setup,settings,tool,sdk,data,result} from './ab-fixture.mjs';

// An explicit file/table allowlist, including trigger bodies. Multiple kernel
// files implement one consistency domain. An isolated restore never runs live.
const writers={
  'isle-world':'isle_landscape isle_role_steps',
  'player-exchange':'world_entities coast_exchange',
  'player-coast':'world_entities entity_containers entity_origins',
  'coast-path':'coast_position coast_ground coast_course world_actors',
  'player-social':'social_speeches social_hearing player_hearing_pending',
  player:'player_binding player_receipts player_travel player_heard world_actors world_entities',
  'player-world':'world_actors world_entities',
  cleanup:'cleanup_failures',
  'town-upgrade':'town_feature_upgrades',
  cognition:'soul_recall_proofs soul_turn_grants cognition_soul cognition_soul_grants cognition_soul_stages cognition_successors cognition_continuity life_habit_controls cognition_history cognition_memory_meta cognition_sleep_jobs cognition_summaries cognition_fts cognition_fts_config cognition_fts_content cognition_fts_data cognition_fts_docsize cognition_fts_idx intent_scope intent_continuations intentions memory_associations persona_cognitions relationship_evidence',
  core:'native_calls resident_inputs social_cooldown social_wakes world_agent_calls world_agent_turns world_clock',
  delivery:'delivery_review_ack delivery_claim delivery_continuity delivery_filter experiences fact_scope facts inbox outbox',
  'soul-memory':'memory_install memory_migration memory_manifest memory_heads life_segments memory_entries memory_revisions memory_sources memory_grants memory_inbox memory_receipts memory_changes memory_reinforcement memory_views memory_timeline memory_terms memory_commands memory_fences memory_sequence memory_delivery_scope',
  'soul-transfer':'soul_transfers town_passages transfer_confirmations',
  'soul-choices':'town_choices choice_installation',
  'soul-provenance':'soul_turn_inputs soul_turn_sources',
  'world-pack-ai':'world_draft_tasks',
  'mod-state':'world_mods world_mod_receipts',
  universe:'world_registry soul_registry soul_world_bindings soul_residency universe_commands choice_requests',
  gate:'app_budget universe_attempts gate_attempt gate_control gate_handoff gate_model',
  'personal-goals':'goal_soul goal_soul_stages commitments commitment_actions commitment_effects personal_interpretations',
  'life-opportunities':'life_dispatch life_opportunities life_opportunity_sources life_body_observations life_opportunity_outcomes',
  'plan-routes':'plan_route_observations plan_route_legs',
  material:'mat_activity_carries mat_body_rule_state mat_focus_targets mat_choices mat_body_dimension_registry mat_body_dimensions mat_body_place_history mat_place_temperatures mat_activities mat_blackouts mat_bodies mat_cursors mat_effects mat_environment mat_grants mat_lights mat_pages entity_consumables entity_readables world_entities',
  'plan-schedule':'schedule_index reminder_cursor due_dispatch reconsider reminder_attempts',
  planning:'appointments calendars plan_authority plan_outcomes plan_receipts',
  runtime:'tool_migrations turn_tool_sets consumption people scope_proof stimuli turns wake_scope',
  'turn-control':'turn_cutoff turns',
  'social-directory':'social_actor_state social_actors world_place_meta',
  social:'joint_activities joint_consents joint_participants joint_revocations social_actor_state social_actors social_event_peers social_expiry_cursor social_expiry_failures social_hearing social_speeches social_streams world_invitations world_place_meta',
  solo:'letters solo_config solo_decisions solo_requests',
  stages:'activities stage_effects world_clock',
  store:'ema_store',
  'town-admin':'town_channel_admin',
  'town-archive':'ema_recovery gate_attempt universe_attempts town_presence restored_store town_channel_links town_channel_outbox town_commands town_inputs town_training turns',
  'town-budget':'town_budget town_budget_quotes town_budget_shared town_spending',
  'town-channels':'town_channel_conflicts town_channel_inbox town_channel_links town_channel_outbox town_channel_quota town_channel_reads town_channel_requests',
  'town-connections':'town_connection_heads',
  'town-growth':'town_notes town_soul_notes town_note_revisions',
  'town-identity':'town_presence town_pause town_baselines town_people town_sessions town_training',
  'town-models':'town_model_preferences',
  'town-room':'chat_thread_state town_action_views town_drafts town_inputs town_messages town_moments town_rate town_readings town_tools',
  'town-world':'town_public_sound',
  town:'town_commands town_revision',
  'world-agent':'environment_advance environment_effects world_agent_seed world_agent_streams world_expiry_cursor world_expiry_failures world_opportunities world_proposals world_sources',
  'environment-rules':'town_environment_config world_place_environment world_weather_spans world_surface_states',
  'world-management':'world_crossings town_arrivals town_book_revisions town_builds town_entity_removals town_place_connections town_place_sight_configs world_actors world_bulletin_notices world_edges world_entities world_place_regions world_place_sights world_places world_sight_vias world_sights',
  'object-rules':'entity_deposits world_entities entity_craft_jobs entity_containers entity_fixtures entity_occupancy entity_transient_occupancy entity_consumables entity_readables entity_origins entity_portions world_plant_states world_notes world_sight_vias mat_pages mat_cursors mat_activities mat_focus_targets mat_choices mat_grants mat_activity_carries',
  world:'world_pack_manifests world_sights world_sight_vias world_place_regions world_place_sights world_observations world_stage_grants world_actors world_calls world_edges world_effects world_entities world_places world_seed',
};
const owns=(module,table)=>writers[module]?.split(' ').includes(table);
test('G04 static owner ledger covers live, fixture and isolated restore writers',()=>{
  const base=new URL('../src/',import.meta.url);
  for(const file of readdirSync(base).filter(n=>n.endsWith('.mjs'))){
    const source=readFileSync(new URL(file,base),'utf8');
    for(const [,table] of source.replace(/BEFORE UPDATE ON town_baselines/g,'').matchAll(/\b(?:INSERT(?: OR \w+)? INTO|REPLACE INTO|UPDATE(?: OR \w+)?|DELETE FROM)\s+(?:main\.)?([\w${}]+)/g)) {
      if(['SET','OF'].includes(table))continue;
      if(file==='core.mjs' && table==='${table}') {
        assert.match(source,/const table=agent\?'world_agent_calls':'native_calls'/);continue;
      }
      assert.ok(owns(file.slice(0,-4),table),`${file} writes ${table}`);
    }
  }
});

test('G04 SQLite authorizer observes the actual I11, config, plan, intent and I08 write stacks',async t=>{
  const violations=[],seen=new Set();let ready=false;
  const f=setup(t,{connections:{view:()=>({}),bind(db){
    db.setAuthorizer((action,table,column,database,trigger)=>{
      if(ready && database==='main' && [sql.SQLITE_INSERT,sql.SQLITE_UPDATE,sql.SQLITE_DELETE].includes(action)) {
        const stack=new Error().stack;
        const module=trigger?({town_authorization_version:'town',town_connection_version:'town',social_cut_grant:'social',town_freeze_sound:'town-world',entity_revoke:'object-rules'})[trigger]:stack.match(/\/src\/([\w-]+)\.mjs:/)?.[1];
        seen.add(table);
        if(!owns(module,table)) violations.push({module,table,trigger});
      }
      return sql.SQLITE_OK;
    });
  }}});
  ready=true;
  const {session}=(await f.add('reader')).people[0];
  await f.send('build',{kind:'facility',name:'Gallery',placeId:'study'});
  await f.say(session,'test');
  const startAt=f.one('SELECT tick FROM world_clock').tick+180;
  f.reply.push(()=>tool('rememberIntent',{operation:'create',text:'test'}),i=>tool('changePlan',{
    operation:'add',planRef:data(i).plan.planRef,goalRef:result(i).intentRef,
    timeWindow:{startAt,endAt:startAt+60,timeZone:'UTC'}}),()=>sdk.assistantText(''));
  await f.pulse();await f.send('settings',settings('reader'));
  assert.deepEqual(violations,[]);
  for(const key of ['social_actors','world_places','town_builds','mat_lights','facts','outbox','inbox','intentions','appointments','schedule_index','turns','turn_cutoff']) assert.ok(seen.has(key),key);
});
