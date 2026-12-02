import type { PoolClient } from 'pg'

// Only explicit ownership edges enter this list. A reference from an independent record
// does not make that record belong to the archived team. The FK checks reject missed edges.
const ownership = [
  [
    'team_id',
    'target',
    'id',
    [
      'business_changes',
      'business_entry_grants',
      'business_evidence',
      'business_fact_positions',
      'business_local_writes',
      'business_record_grants',
      'business_record_index',
      'business_sources',
      'business_source_facts',
      'business_work_rounds',
      'employee_forward_requests',
      'material_employee_grants',
      'material_team_uses',
      'platform_credentials',
      'project_application_connections',
      'team_accounts',
      'team_application_oauth',
      'team_archives',
      'team_employees',
      'team_environment_program_permissions',
      'team_environments',
      'team_handoff_rules',
      'team_lifecycle_requests',
      'team_local_mcp_checks',
      'team_mcp_checks',
      'team_name_changes',
      'team_preparations',
      'team_resources',
      'team_responsibility_choices',
      'work_action_calls',
      'work_assignment_requests',
      'work_assignments',
      'work_briefs',
      'work_delivery_requests',
      'work_review_places',
      'work_tasks',
      'work_turns',
    ],
  ],
  [
    'resource_id',
    'resources',
    'id',
    [
      'material_package_uses',
      'team_local_mcp_sessions',
      'team_presentation_receipts',
      'team_resource_artifacts',
      'team_resource_bindings',
      'team_resource_enabled_periods',
      'team_resource_presentations',
      'team_skill_detach_requests',
      'team_skill_directories',
    ],
  ],
  [
    'plan_id',
    'resources',
    'id',
    [
      'briefing_runs',
      'briefing_settings',
      'conversation_plan_actions',
      'work_budget_decisions',
      'work_plan_budgets',
      'work_plan_cursors',
      'work_plan_handoffs',
      'work_plan_inputs',
      'work_plan_occurrences',
      'work_plan_schedules',
    ],
  ],
  [
    'application_id',
    'resources',
    'id',
    ['team_mcp_catalogs', 'team_mcp_connection_requests', 'dialogue_application_connections'],
  ],
  ['source_id', 'sources', 'id', ['business_sync_rules']],
  [
    'rule_id',
    'rules',
    'id',
    [
      'business_collection_jobs',
      'business_collection_schedules',
      'business_collection_ticks',
      'business_source_events',
      'business_sync_batches',
    ],
  ],
  ['job_id', 'collector_jobs', 'id', ['business_collection_parts']],
  ['record_id', 'records', 'id', ['business_record_versions']],
  [
    'change_id',
    'changes',
    'id',
    ['business_change_decisions', 'business_change_editions', 'business_change_targets'],
  ],
  [
    'task_id',
    'tasks',
    'id',
    [
      'business_employee_entry_keys',
      'conversation_task_sources',
      'discussion_task_references',
      'discussion_task_requests',
      'discussion_task_sources',
      'employee_api_rounds',
      'task_dialogue_drafts',
      'task_environment_copy_requests',
      'work_assignee_changes',
      'work_assignment_facts',
      'work_budgets',
      'work_material_reads',
      'work_material_references',
      'work_report_versions',
    ],
  ],
  [
    'report_id',
    'reports',
    'id',
    [
      'project_milestone_delivery_reports',
      'project_publication_jobs',
      'report_memory_triggers',
      'work_report_decisions',
      'work_report_evidence',
    ],
  ],
  ['source_task', 'tasks', 'id', ['work_handoff_holds']],
  [
    'handoff_id',
    'handoffs',
    'id',
    ['work_handoff_events', 'work_handoff_material_waits', 'work_handoff_source_updates'],
  ],
  ['edition_id', 'handovers', 'id', ['work_handoff_files']],
  ['gap_id', 'gaps', 'id', ['work_gap_decisions', 'work_gap_history']],
  [
    'employee_id',
    'employees',
    'id',
    [
      'discussion_members',
      'employee_api_grants',
      'employee_dialogues',
      'employee_lifecycle_requests',
      'employee_profile_editions',
      'employee_profile_requests',
      'employee_retirements',
      'employee_skill_application_accounts',
      'employee_skill_program_grants',
      'employee_tool_grants',
      'project_members',
      'project_removed_members',
    ],
  ],
  ['grant_id', 'tool_grant_ids', 'id', ['application_connection_grants']],
  [
    'work_id',
    'api_works',
    'id',
    ['employee_api_events', 'employee_api_requests', 'employee_api_results'],
  ],
  ['event_id', 'api_events', 'id', ['employee_api_notifications']],
  [
    'draft_id',
    'drafts',
    'id',
    ['team_draft_questions', 'team_draft_requests', 'team_resource_draft_editions'],
  ],
  [
    'conversation_id',
    'dialogues',
    'id',
    [
      'conversation_assistance',
      'conversation_attachment_uploads',
      'conversation_directories',
      'conversation_management_requests',
      'conversation_messages',
      'conversation_place_requests',
      'conversation_places',
      'daily_memory_choices',
      'delegated_tool_reviews',
      'dialogue_folder_entries',
      'dialogue_tool_grant_requests',
      'employee_dialogue_requests',
      'project_creation_sources',
      'record_conversation_requests',
      'workbench_terminals',
    ],
  ],
  [
    'message_id',
    'messages',
    'id',
    ['conversation_model_triggers', 'conversation_task_batches', 'daily_memory_job_messages'],
  ],
  ['upload_id', 'uploads', 'id', ['conversation_attachment_parts']],
  [
    'execution_id',
    'runs',
    'id',
    [
      'agent_model_attempts',
      'assistant_context_sources',
      'dialogue_material_sources',
      'employee_dialogue_inputs',
      'employee_dialogue_roles',
      'execution_commands',
      'execution_events',
      'execution_files',
      'team_skill_invocations',
      'work_operations',
      'workflow_notifications',
    ],
  ],
  ['operation_id', 'operations', 'id', ['work_approvals']],
  ['approval_id', 'approvals', 'id', ['approval_decisions']],
  ['file_id', 'files', 'id', ['execution_file_grants', 'execution_file_parts']],
  ['entry_id', 'memories', 'id', ['memory_versions', 'project_memory_shares']],
  [
    'publication_id',
    'publications',
    'id',
    ['artifact_publication_files', 'discussion_published_artifacts'],
  ],
  ['id', 'publications', 'id', ['artifact_withdrawals', 'artifact_publications']],
] as const

// Later sections use the same snapshot as these selections. Accumulate predicates for
// a table so that each physical row is targeted by at most one write in the statement.
function deleteTeamRows() {
  const predicates = new Map<string, string[]>()
  const add = (table: string, predicate: string) => {
    const existing = predicates.get(table) ?? []
    existing.push(predicate)
    predicates.set(table, existing)
  }
  for (const [column, source, key, tables] of ownership)
    for (const table of tables) add(table, `${column} IN (SELECT ${key} FROM ${source})`)
  for (const [table, source] of [
    ['conversations', 'dialogues'],
    ['executions', 'runs'],
    ['side_chats', 'sides'],
    ['work_handoffs', 'handoffs'],
    ['work_handoff_editions', 'handovers'],
    ['work_report_gaps', 'gaps'],
    ['employee_api_works', 'api_works'],
    ['team_resource_drafts', 'drafts'],
    ['memory_entries', 'memories'],
  ])
    add(table!, `id IN (SELECT id FROM ${source})`)
  add(
    'work_handoff_intents',
    'source_task IN (SELECT id FROM tasks) OR handoff_id IN (SELECT id FROM handoffs)',
  )
  add(
    'side_returns',
    'parent_id IN (SELECT id FROM dialogues) OR side_id IN (SELECT id FROM sides)',
  )
  add('team_skill_hosts', 'node_id IN (SELECT node_id FROM paired_nodes)')
  add('team_local_mcp_sessions', 'execution_id IN (SELECT id FROM runs)')
  add('employee_skill_application_calls', 'invocation_id IN (SELECT id FROM invocations)')
  add(
    'employee_skill_local_invocations',
    'parent_id IN (SELECT id FROM invocations) OR child_id IN (SELECT id FROM invocations)',
  )
  add('project_publication_jobs', 'publication_id IN (SELECT id FROM publications)')
  add('workbench_terminals', 'node_id IN (SELECT node_id FROM paired_nodes)')
  add('tool_grants', 'environment_id IN (SELECT environment_id FROM paired_nodes)')
  add('auxiliary_attempts', 'team_id=$1 OR conversation_id IN (SELECT id FROM dialogues)')
  add(
    'briefing_deliveries',
    'run_id IN (SELECT id FROM briefing_runs WHERE plan_id IN (SELECT id FROM resources))',
  )
  add('group_side_returns', 'side_id IN (SELECT id FROM sides)')
  add(
    'work_budget_decisions',
    'task_id IN (SELECT id FROM tasks) OR turn_id IN (SELECT id FROM turns)',
  )
  add('work_handoff_intents', 'turn_id IN (SELECT id FROM turns)')
  add('work_handoff_material_waits', 'turn_id IN (SELECT id FROM turns)')
  for (const table of ['material_versions', 'material_search_passages', 'material_write_requests'])
    add(table, '(document_id,version) IN (SELECT document_id,version FROM private_editions)')
  add('team_skill_program_permissions', 'artifact_id IN (SELECT id FROM program_artifacts)')
  add('employee_skill_program_grants', 'artifact_id IN (SELECT id FROM program_artifacts)')
  add('employee_skill_application_accounts', 'artifact_id IN (SELECT id FROM program_artifacts)')
  add('business_collection_ticks', 'node_job IN (SELECT id FROM collector_jobs)')
  add(
    'attention_entries',
    `workspace_id=$2 AND (
    (source_kind='task' AND source_id IN (SELECT id FROM tasks)) OR
    (source_kind='approval' AND source_id IN (SELECT id FROM approvals))
  )`,
  )
  return [...predicates]
    .map(
      ([table, filters], i) =>
        `drop_${i} AS (DELETE FROM ${table} WHERE ${filters.map((filter) => `(${filter})`).join(' OR ')})`,
    )
    .join(',\n')
}
const deletions = deleteTeamRows()

export async function deletePrivateTeamData(client: PoolClient, team: string, workspace: string) {
  const { rows } = await client.query<{
    nodeIds: string[]
    fileIds: string[]
    schedules: string[]
  }>(
    `WITH RECURSIVE target AS (SELECT id FROM teams WHERE id=$1 AND workspace_id=$2),
    employees AS (SELECT id FROM team_employees WHERE team_id=$1),
    resources AS (SELECT id FROM team_resources WHERE team_id=$1),
    program_artifacts AS (SELECT id FROM team_resource_artifacts WHERE resource_id IN (SELECT id FROM resources)),
    turns AS (SELECT id FROM work_turns WHERE team_id=$1),
    private_editions AS (
      SELECT v.document_id,v.version,v.file_id FROM material_versions v
      JOIN material_documents d ON d.id=v.document_id AND d.workspace_id=$2
      WHERE v.team_id=$1 AND d.head<>v.version AND NOT EXISTS(
        SELECT 1 FROM project_material_shares p WHERE p.document_id=v.document_id AND p.version=v.version
      ) AND NOT EXISTS(
        SELECT 1 FROM discussion_attachments p WHERE p.document_id=v.document_id AND p.version=v.version
      ) AND NOT EXISTS(
        SELECT 1 FROM material_team_uses u WHERE u.team_id<>$1 AND u.document_id=v.document_id
          AND v.version IN(u.local_version,u.base_version,u.version)
      ) AND NOT EXISTS(
        SELECT 1 FROM work_material_references r JOIN work_tasks t ON t.id=r.task_id
        WHERE t.team_id<>$1 AND r.document_id=v.document_id AND r.version=v.version
      )
    ),
    tasks AS (SELECT id,conversation_id FROM work_tasks WHERE team_id=$1),
    records AS (SELECT id FROM business_record_index WHERE team_id=$1),
    sources AS (SELECT id FROM business_sources WHERE team_id=$1),
    rules AS (SELECT id FROM business_sync_rules WHERE source_id IN (SELECT id FROM sources)),
    changes AS (SELECT id FROM business_changes WHERE team_id=$1),
    collector_jobs AS (SELECT id FROM business_collection_jobs WHERE rule_id IN (SELECT id FROM rules)),
    reports AS (SELECT id FROM work_report_versions WHERE task_id IN (SELECT id FROM tasks)),
    drafts AS (SELECT id FROM team_resource_drafts WHERE target_team=$1 OR adopted_team=$1),
    paired_nodes AS (SELECT node_id,environment_id FROM node_bindings WHERE team_id=$1 AND workspace_id=$2),
    sides(id) AS (
      SELECT id FROM side_chats
      WHERE employee_id IN (SELECT id FROM employees) OR environment_id IN (SELECT environment_id FROM paired_nodes)
         OR parent_id IN (SELECT conversation_id FROM employee_dialogues WHERE employee_id IN (SELECT id FROM employees))
         OR parent_id IN (SELECT conversation_id FROM tasks WHERE id IN (SELECT task_id FROM work_assignments WHERE team_id=$1))
      UNION
      SELECT side.id FROM side_chats side JOIN sides parent ON parent.id=side.parent_id
    ),
    dialogues AS (
      SELECT conversation_id AS id FROM employee_dialogues WHERE employee_id IN (SELECT id FROM employees)
      UNION SELECT id FROM sides
      UNION SELECT conversation_id FROM tasks WHERE id IN (SELECT task_id FROM work_assignments WHERE team_id=$1)
      UNION SELECT conversation_id FROM team_draft_questions WHERE draft_id IN (SELECT id FROM drafts)
    ),
    messages AS (SELECT id FROM conversation_messages WHERE conversation_id IN (SELECT id FROM dialogues)),
    uploads AS (SELECT id FROM conversation_attachment_uploads WHERE conversation_id IN (SELECT id FROM dialogues)),
    runs AS (SELECT id FROM executions WHERE task_id IN (SELECT id FROM tasks) OR conversation_id IN (SELECT id FROM dialogues)),
    operations AS (SELECT id FROM work_operations WHERE execution_id IN (SELECT id FROM runs)),
    approvals AS (SELECT id FROM work_approvals WHERE operation_id IN (SELECT id FROM operations)),
    invocations AS (SELECT id FROM team_skill_invocations WHERE execution_id IN (SELECT id FROM runs)),
    files AS (SELECT id FROM execution_files WHERE execution_id IN (SELECT id FROM runs)),
    tool_grant_ids AS (SELECT id FROM employee_tool_grants WHERE employee_id IN (SELECT id FROM employees)),
    api_works AS (SELECT id FROM employee_api_works WHERE employee_id IN (SELECT id FROM employees)),
    api_events AS (SELECT id FROM employee_api_events WHERE work_id IN (SELECT id FROM api_works)),
    memories AS (SELECT id FROM memory_entries WHERE workspace_id=$2 AND kind='employee' AND subject_id IN (SELECT id FROM employees)),
    handoffs AS (SELECT id FROM work_handoffs WHERE source_task IN (SELECT id FROM tasks) OR child_task IN (SELECT id FROM tasks)),
    handovers AS (SELECT id FROM work_handoff_editions WHERE handoff_id IN (SELECT id FROM handoffs)),
    gaps AS (SELECT id FROM work_report_gaps WHERE child_task IN (SELECT id FROM tasks) OR origin_report IN (SELECT id FROM reports)),
    publications AS (SELECT id FROM artifact_publications WHERE workspace_id=$2 AND team_id=$1),
    ${deletions},
    revoke_nodes AS (
      UPDATE node_bindings SET revoked_at=COALESCE(revoked_at,statement_timestamp()),profile=NULL
      WHERE node_id IN (SELECT node_id FROM paired_nodes)
    ),
    unlink_places AS (
      UPDATE conversation_places SET team_id=NULL,
        environment_id=CASE WHEN environment_id IN (SELECT environment_id FROM paired_nodes) THEN NULL ELSE environment_id END,
        revision=revision+1 WHERE team_id=$1 AND conversation_id NOT IN (SELECT id FROM dialogues)
    ),
    unlink_directories AS (
      DELETE FROM environment_project_folders WHERE environment_id IN (SELECT environment_id FROM paired_nodes)
    ),
    unlink_node_directories AS (
      DELETE FROM conversation_directories WHERE environment_id IN (SELECT environment_id FROM paired_nodes)
        AND conversation_id NOT IN (SELECT id FROM dialogues)
    ),
    unlink_group_hosts AS (
      UPDATE discussion_groups SET coordinator_id=NULL,revision=revision+1 WHERE coordinator_id IN (SELECT id FROM employees)
    ),
    keep_group_messages AS (
      UPDATE discussion_messages SET employee_id=NULL WHERE employee_id IN (SELECT id FROM employees)
    ),
    unlink_leaders AS (
      UPDATE projects SET leader_id=NULL,needs_leader=true,revision=revision+1,updated_at=statement_timestamp()
      WHERE leader_id IN (SELECT id FROM employees)
    ),
    keep_contributions AS (
      UPDATE memory_entries SET contributor_id=NULL WHERE contributor_id IN (SELECT id FROM employees)
        AND id NOT IN (SELECT id FROM memories)
    ),
    detach_followups AS (
      UPDATE work_assignments SET
        parent_task=CASE WHEN parent_task IN (SELECT id FROM tasks) THEN NULL ELSE parent_task END,
        previous_task=CASE WHEN previous_task IN (SELECT id FROM tasks) THEN NULL ELSE previous_task END
      WHERE team_id<>$1 AND (parent_task IN (SELECT id FROM tasks) OR previous_task IN (SELECT id FROM tasks))
    )
    SELECT ARRAY(SELECT node_id FROM paired_nodes) AS "nodeIds",
           ARRAY(
             SELECT id FROM files
             UNION SELECT file_id FROM conversation_attachment_uploads WHERE id IN (SELECT id FROM uploads)
             UNION SELECT stored_id FROM business_evidence WHERE team_id=$1
             UNION SELECT stored_id FROM artifact_publication_files WHERE publication_id IN (SELECT id FROM publications)
             UNION SELECT id FROM program_artifacts
             UNION SELECT file_id FROM private_editions WHERE file_id IS NOT NULL
             UNION SELECT id FROM collector_jobs
           ) AS "fileIds",
           ARRAY(
             SELECT 'plan-' || plan_id::text FROM work_plan_schedules WHERE plan_id IN (SELECT id FROM resources)
             UNION SELECT 'source-' || rule_id::text FROM business_collection_schedules WHERE rule_id IN (SELECT id FROM rules)
           ) AS schedules`,
    [team, workspace],
  )
  return rows[0]!
}
