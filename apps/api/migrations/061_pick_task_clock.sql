-- How long an order really took to pick. The clock lives in one trigger because five different places complete a task.
-- Pauses are left out, and only the order is timed: nothing here says who picked it.
ALTER TABLE pick_tasks
  ADD COLUMN completed_at   timestamptz,
  ADD COLUMN active_since   timestamptz,
  ADD COLUMN worked_seconds integer NOT NULL DEFAULT 0;

CREATE FUNCTION pick_task_clock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.active_since IS NOT NULL THEN
      NEW.worked_seconds := OLD.worked_seconds + greatest(0, extract(epoch FROM now() - OLD.active_since))::int;
      NEW.active_since := NULL;
    END IF;
    IF NEW.status = 'in_progress' THEN NEW.active_since := now(); END IF;
    IF NEW.status = 'completed' THEN NEW.completed_at := now(); END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pick_task_clock BEFORE UPDATE OF status ON pick_tasks FOR EACH ROW EXECUTE FUNCTION pick_task_clock();
