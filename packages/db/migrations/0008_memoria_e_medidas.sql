CREATE TABLE `memory_pending` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`project_path` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `memory_pending_by_project` ON `memory_pending` (`workspace_id`,`user_id`,`project_path`);
--> statement-breakpoint
CREATE TABLE `response_metrics` (
	`message_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`tier` text NOT NULL,
	`memory_chars` integer DEFAULT 0 NOT NULL,
	`input_chars` integer DEFAULT 0 NOT NULL,
	`project_reads` integer DEFAULT 0 NOT NULL,
	`pieces` integer DEFAULT 0 NOT NULL,
	`piece_prompt_chars` integer DEFAULT 0 NOT NULL,
	`regenerated` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `response_metrics_by_time` ON `response_metrics` (`workspace_id`,`user_id`,`created_at`);
