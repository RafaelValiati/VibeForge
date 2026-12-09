ALTER TABLE `projects` ADD `auto_check` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `projects` ADD `auto_apply` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `operations` ADD `smart_calls` integer DEFAULT 0 NOT NULL;
