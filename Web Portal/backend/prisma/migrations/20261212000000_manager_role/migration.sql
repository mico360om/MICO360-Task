-- Manager role (owner, approved 10 Dec 2026): the company-wide Manager role, between Employee and Administrator
-- (data only, idempotent like the other built-in roles; safe to run twice, on MySQL 8 and MariaDB 11.8 alike).
-- Not a project's MANAGER member (project_members.role): this is a role on the account, shown as "Manager".
INSERT IGNORE INTO `roles` (`id`, `name`, `description`) VALUES
  ('role_builtin_manager', 'MANAGER', 'Leads their companies: every project there, Management and Reports');
