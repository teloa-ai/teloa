export const exposedDirectoryItem = (alias: string) =>
  'to_jsonb(' + alias + ")-ARRAY['rank','workspace','owner','total'] AS item"

/** These read projections keep the original task directory useful while Workers or Nodes are offline. */
export const tasks = `SELECT t.id,t.title,t.state,d.id AS "teamId",d.name AS "teamName",w.id AS workspace,w.owner_id AS owner,
   t.conversation_id AS "conversationId",source.id AS "sourceConversationId",group_source.group_id AS "sourceGroupId",CASE WHEN source.id IS NOT NULL THEN origin.id ELSE group_source.message_id END AS "sourceMessageId",copied.source_task_id AS "environmentCopyFrom",t.created_at AS "createdAt",date_trunc('milliseconds',t.updated_at) AS "updatedAt",
   a.plan_id AS "planId",a.round,a.record_id AS "recordId",f.version_id AS "recordVersionId",a.first_fact AS "factId",a.template_version_id AS "templateVersionId",
   p.id AS "employeeId",p.name AS "employeeName",a.reviewer,COALESCE(a.owner_handles,false) AS "ownerHandles",COALESCE(request.goal,brief.goal) AS goal,
   brief.project_id AS "projectId",brief.id AS "briefId",brief.kind AS "briefKind",brief.criteria,
   CASE WHEN slot.id IS NOT NULL THEN jsonb_build_object('id',slot.id,'scheduledAt',slot.scheduled_at,'timezone',slot.timezone,'localTime',slot.local_slot,'missedCount',slot.missed_count) END AS occurrence,
   notice.category AS attention,notice.id AS "attentionId",run.id AS "executionId",run.state AS "executionState",COALESCE(run.stopping,false) AS stopping,
   CASE WHEN accepted.id IS NOT NULL THEN jsonb_build_object('id',accepted.id,'title',accepted.title,'version',accepted.version) END AS "acceptedReport",
   CASE WHEN notice.category='approval' THEN 0 WHEN notice.category='quota' THEN 1 WHEN notice.category='review' THEN 2 WHEN t.state='blocked' THEN 3 ELSE 4 END AS rank
  FROM work_tasks t JOIN visible_teams d ON d.id=t.team_id JOIN workspaces w ON w.id=d.workspace_id
  JOIN conversations c ON c.id=t.conversation_id AND c.workspace_id=w.id AND c.owner_id=w.owner_id
  LEFT JOIN conversation_task_sources linked ON linked.task_id=t.id AND linked.workspace_id=w.id
  LEFT JOIN task_environment_copy_requests copied ON copied.task_id=t.id AND copied.workspace_id=w.id
  LEFT JOIN discussion_task_sources group_source ON group_source.task_id=t.id AND group_source.workspace_id=w.id
  LEFT JOIN conversation_messages origin ON origin.id=linked.message_id
  LEFT JOIN directory_conversations source ON group_source.task_id IS NULL AND source.id=coalesce(origin.conversation_id,c.id) AND source.owner_id=w.owner_id AND source.workspace_id=w.id
  LEFT JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_employees p ON p.id=a.employee_id AND p.team_id=d.id
  LEFT JOIN work_briefs brief ON brief.id=a.brief_id AND brief.team_id=d.id
  LEFT JOIN business_source_facts f ON f.id=a.first_fact AND f.team_id=d.id
  LEFT JOIN work_plan_occurrences slot ON slot.id=a.occurrence_id
  LEFT JOIN LATERAL (SELECT q.goal FROM work_assignment_requests q WHERE q.task_id=t.id AND q.goal IS NOT NULL ORDER BY q.created_at DESC,q.request_id LIMIT 1) request ON true
  LEFT JOIN LATERAL (SELECT e.id,e.state,u.stop_requested_at IS NOT NULL AS stopping FROM executions e JOIN conversation_messages m ON m.id=e.input_id
    LEFT JOIN work_turns u ON u.execution_id=e.id WHERE e.task_id=t.id ORDER BY m.sequence DESC,e.id DESC LIMIT 1) run ON true
  LEFT JOIN LATERAL (SELECT rv.id,rv.title,rv.version FROM work_report_versions rv WHERE rv.task_id=t.id AND rv.status='accepted' AND t.state='completed' ORDER BY rv.version DESC LIMIT 1) accepted ON true
  LEFT JOIN LATERAL (SELECT n.id,n.category FROM workbench_attention n JOIN (
    SELECT 'task-assignee' AS kind,t.id
    UNION ALL SELECT 'work-report',rv.id FROM work_report_versions rv WHERE rv.task_id=t.id
    UNION ALL SELECT 'work-quota',u.id FROM work_turns u WHERE u.task_id=t.id
    UNION ALL SELECT 'employee-handoff',i.turn_id FROM work_handoff_intents i WHERE i.source_task=t.id
    UNION ALL SELECT 'handoff-material',h.id FROM work_handoffs h WHERE h.source_task=t.id
    UNION ALL SELECT 'handoff-source',u.id FROM work_handoff_source_updates u JOIN work_handoffs h ON h.id=u.handoff_id WHERE h.source_task=t.id
    UNION ALL SELECT 'tool-approval',pr.id FROM executions e JOIN work_operations o ON o.execution_id=e.id JOIN work_approvals pr ON pr.operation_id=o.id WHERE e.task_id=t.id
  ) targets ON n.source_kind=targets.kind AND n.source_id=targets.id
    WHERE n.workspace_id=w.id AND n.owner_id=w.owner_id AND n.resolved_at IS NULL
    ORDER BY CASE n.category WHEN 'approval' THEN 0 WHEN 'quota' THEN 1 ELSE 2 END,n.id LIMIT 1) notice ON true`

export const plans = `SELECT r.id,v.definition->>'title' AS title,d.id AS "teamId",d.name AS "teamName",w.id AS workspace,w.owner_id AS owner,r.id AS "planId",
   r.plan_archived_at AS "archivedAt",r.plan_archive_revision AS "archiveRevision",
   CASE WHEN r.enabled THEN 'active' ELSE 'paused' END AS state,v.id AS "versionId",v.version,v.definition->>'description' AS description,
   v.definition->'definition'->>'trigger' AS trigger,COALESCE(s.expression,v.definition->'definition'->>'schedule') AS schedule,s.timezone,
   period.opened_at AS "enabledAt",period.closed_at AS "pausedAt",date_trunc('milliseconds',GREATEST(period.closed_at,period.opened_at,prep.created_at,person.changed_at)) AS "updatedAt",
   person.employee_id AS "employeeId",person.name AS "employeeName",person.revision AS "assigneeRevision",template.id AS "templateId",template.version AS "templateVersionId",template.title AS "templateTitle",
   (SELECT count(*)::int FROM work_assignments a WHERE a.plan_id=r.id) AS "taskCount",
   (SELECT count(*)::int FROM work_plan_inputs i WHERE i.plan_id=r.id AND i.outcome='optional') AS "optionalCount",
   CASE WHEN r.enabled THEN 0 ELSE 1 END AS rank
  FROM team_resources r JOIN team_versions v ON v.id=r.version_id JOIN visible_teams d ON d.id=r.team_id JOIN workspaces w ON w.id=d.workspace_id
  JOIN team_preparations prep ON prep.id=r.preparation_id
  LEFT JOIN work_plan_schedules s ON s.plan_id=r.id
  LEFT JOIN LATERAL (SELECT opened_at,closed_at FROM team_resource_enabled_periods WHERE resource_id=r.id ORDER BY opened_at DESC LIMIT 1) period ON true
  LEFT JOIN team_plan_assignees person ON person.plan_id=r.id AND person.team_id=r.team_id
  LEFT JOIN LATERAL (SELECT adopted.id,linked.id AS version,linked.definition->>'title' AS title FROM jsonb_array_elements(v.definition->'dependencies') ref JOIN team_versions linked ON
     (linked.source,linked.kind,linked.resource_key,linked.version)=(ref->'resource'->>'source',ref->'resource'->>'kind',ref->'resource'->>'key',ref->'resource'->>'version')
     JOIN team_resources adopted ON adopted.version_id=linked.id AND adopted.team_id=r.team_id WHERE ref->>'name'=v.definition->'definition'->>'template') template ON true
  WHERE r.kind='plan'`
