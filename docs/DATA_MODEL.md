# CAPITAL OS — модель данных

Проектная схема. PostgreSQL хранит исходные факты, историю действий и настройки. Показатели вычисляются из согласованного снимка. Формулы и семантика описаны в [ENGINE_SPEC.md](ENGINE_SPEC.md).

## Общие правила

- Сущности пользователя имеют UUID, owner_id и время создания. Изменяемые записи имеют revision и updated_at. FK между доменными таблицами включают owner_id, чтобы исключить ссылки между профилями. Для справочников используются архивирование и фильтр доступности при вводе.
- Деньги хранятся в bigint в тиынах. В JSON передаются десятичными строками. Пользовательская дата имеет тип date. Моменты сохранения, доставки и входа — timestamptz. Привязка локальной даты к моменту определяется в Asia/Almaty. PostgreSQL BIGINT, точность сериализации и часовой пояс проверяются тестами.
- Денежные движения имеют неизменяемые версии. Изменение создаёт полную новую версию и новые проводки. Активное состояние определяется ссылкой на текущую версию. Удаление создаёт версию со статусом void. Для расчёта по состоянию на дату используются текущие действующие версии с effective_date до включительной границы расчёта. Экспорт сохраняет историю всех версий и дат правок.

## Учёт

| Сущность | Поля и ограничения |
| --- | --- |
| users | id, telegram_user_id unique, created_at; идентичность сопоставляется после проверки Telegram. |
| user_settings | owner_id unique, timezone, currency, locale, reserve_floor_minor и preferences; валюта первого релиза KZT. |
| accounts | id, owner_id, name, kind cash/bank/other, liquid, status active/archived, opened_on; начальный баланс отражается операцией. |
| categories | id, owner_id, parent_id, type income/expense, essential_default, archived; MVP ограничивает дерево одним уровнем вложенности. |
| tags, transaction_tags | Владелец, нормализованное уникальное имя и связи с версиями операций. |
| transactions | id, owner_id, current_revision_id, version, source; уникальный внешний идентификатор в границах согласованного источника и счёта, где он предоставлен источником. |
| transaction_history | id, transaction_id, revision, kind, status, amount_minor, effective_date, category_id, comment, essential, one_off, original_transaction_id для возврата, recorded_at. Уникальность пары transaction_id и revision. |
| postings | revision_id, account_id или liability_id, signed_minor; ровно одна цель на строку. Комплект и знаки проводок определяются типом операции. |
| reconciliations | account_id, observed_date, observed_minor, computed_minor_at_check, linked_adjustment_id; корректировка создаётся после подтверждения. |
| liabilities | id, owner_id, name, opened_on, status, terms; остаток обязательства вычисляется из проводок. |
| command_receipts | owner_id, idempotency_key, request_digest, committed_version и ссылка на результат; уникальная пара owner_id и idempotency_key. |
| dataset_versions | owner_id, version; монотонная версия меняется в транзакции любой значимой записи. |

Деньги в amount_minor положительны, за исключением явно нулевого начального состояния без операции. Знак хранится в проводках. Возврат привязывается к исходному расходу и суммарно ограничен его действующей величиной. Покрытые возвратами операции и связанные с планом зачисления или платежи изменяются только согласованной командой, сохраняющей связи и ограничения. Для архивированных счетов сохраняется остаток. Закрытие счёта запрещено при ненулевом остатке или активных зависимостях. Финансовая история не удаляется каскадом при архивировании справочника.

## Планирование, фонды и обучение

| Сущность | Поля и ограничения |
| --- | --- |
| budgets | scope category/all, cadence day/week/month, start_date, end_date, limit_minor, carry_enabled. Пересекающиеся конфигурации одного scope и cadence запрещены. |
| recurring_payments | rule_version, start_date, local_time при необходимости, cadence, interval, anchor_day, end_date, amount_minor, category_id. |
| financial_events | id, rule_id nullable, occurrence_key, nominal_date, effective_date nullable, amount_minor, direction, state, required, revision. Уникальность occurrence_key в рамках правила и владельца. |
| expected_incomes | event_id unique, quoted_amount_minor, confidence planned/confirmed, cancelled_at. Paid и outstanding вычисляются из связанных операций. |
| income_receipts, event_settlements | target_id, transaction_id unique, allocated_minor; ординарная операция относится к одному плану. Сумма allocations ограничена действующими суммами плана и операции. |
| reservations | id, owner_id, account_id, event_id или fund_id, funded_minor, activated_on, released_on и state; ровно одна цель. Платёж, остаток резерва и закрытие события обновляются атомарно. |
| goals | title, target_minor, target_date nullable, fund_id unique, status. |
| funds | title, kind emergency/gifts/education/business/custom, status. Наполнение выводится из активных резервов по фонду. |
| lessons | id, content_version, skill_id, prerequisite_ids, difficulty, sequence, content_ref; публикуются после проверки структуры и графа. |
| lesson_progress | owner_id, lesson_id, content_version, current_state, updated_at. |
| quiz_attempts | attempt_id unique, lesson_id, content_version, score numerator/denominator, checked_at, grading_version. |
| review_schedule | owner_id, lesson_id, content_version, due_on, interval_index, last_attempt_id; обновляется вместе с попыткой. |

## Уведомления, импорт и служебные данные

| Сущность | Поля и ограничения |
| --- | --- |
| notification_settings | timezone, quiet_start/end, kinds_enabled, report_schedule, show_amounts, consent. |
| notifications | owner_id, logical_key, kind, scheduled_at, delivery_state, lease_until; unique(owner_id, logical_key). |
| notification_history | notification_id, attempt, attempted_at, outcome, provider_message_id nullable; без секретов и исходного initData. |
| import_batches, import_items | format_version, checksum, state, created_at, parse_errors, fingerprints и решения по строкам. Исходные банковские файлы не сохраняются по умолчанию. |
| sessions, consumed_telegram_init | хеши токенов и отпечатков, внутренний владелец, expires_at, revoked_at; доступ только у серверных операций. |

## Целостность и индексы

- Индексы событий по owner_id, effective_date, state, журнала по owner_id и effective_date, проводок по account_id и revision_id, заданий по delivery_state и scheduled_at. Уникальные ключи предотвращают повторы команд, экземпляров и доставки.
- Денежные диапазоны, enums, проверки одной ссылки из нескольких и уникальность задаются ограничениями SQL. Межстрочные инварианты проверяются транзакционной командой с блокировками связанных записей в стабильном порядке. При переимпорте и восстановлении применяется та же проверка модели.
- Публичный интерфейс не принимает owner_id как удостоверение допуска. RLS, ограниченные гранты и серверная проверка прав описаны в [ARCHITECTURE.md](ARCHITECTURE.md).

## Контракты переносимости

CSV в UTF-8 содержит действующий журнал с датами ISO, идентификаторами, типом, статусом, счетами, категорией, тегами, суммой и комментарием. Текстовые ячейки с опасными формульными префиксами экранируются в CSV для открытия в таблицах. Экспорт расширенного журнала и всех его версий выполняется в JSON.

JSON содержит format_version, exported_at, dataset_version, валюту, настройки, счета, категории, теги, полную историю и проводки, сверки, бюджеты, правила, события, связи платежей и поступлений, долги, резервы, цели, фонды и историю завершённых импортов с происхождением операций. Прикладная копия включает также настройки уведомлений и учебный прогресс. Сеансы, Telegram ID, журналы доставки, серверные секреты и незавершённые импорты исключены. Восстановление связывает данные с текущим подтверждённым владельцем, запускает уведомления только после явного включения и создаёт новый набор ключей доставки для будущих событий. Неизвестная новая версия отклоняется, известная старая мигрируется до применения. При полном удалении данных удаляются строки пользователя и сеансы. Ранее скачанными копиями управляет их владелец.

## Уточнения этапа 1

| Хранение | Назначение |
| --- | --- |
| transaction_history.income_kind | earned, parental_support, gift, other_external. Обязательно для income. Остальные виды движения имеют null. Поле source_id применяется только к income и обозначает ссылку на пользовательский источник. |
| income_sources | id, owner_id, name, income_kind, archived. Источник согласован с классом дохода. |
| consumption_allocations | revision_id, local_date, amount_minor, sequence; сумма частей равна исходной покупке. Части возврата содержат ссылку на исходную версию и хранят знаковые поправки. |
| regular_expense_plans | owner_id, category_id, amount_per_day_minor, start_date, end_exclusive nullable. Запрет пересечения однокатегорийных интервалов. Бюджет прогноза является явным пользовательским вводом. |
| forecast_category_coverage | category_id, covered_from, covered_through; подтверждённое покрытие для выборки последних 28 завершённых дней; нулевые дни внутри покрытия значимы. |
| user_settings.analytics | history_covered_from, anomaly_window_days, anomaly_min_count, anomaly_floor_by_category, deltas и единицы сравнения. |
| financial_events | Уточнение: settlement_account_id nullable, is_required, recurrence_id, category_id, effective_date nullable и состояние. Для датируемого прогноза требуются корректная дата и денежный тип. |
| goals, goal_contributions | График будущих взносов: goal_id, account_id, local_date, amount_minor, state, связанная подтверждённая запись nullable. Планы не участвуют в фактическом наполнении. |
| reservations | activated_on и стабильный ID задают приоритет покрытия в пределах счёта. funded_minor в исходной схеме означает величину выделения пользователя; в реализации используется имя amountMinor. Фактическое покрытие вычисляется, не хранится отдельным остатком. |
| transaction_history | Дополнительные признаки: coverage_days, scheduled_event_id, budget_scope, normalised_payee; timeline записей хранит период и назначение распределения. |
| engine_config_versions | Версия правил, forecast_history_days, percentile_policy, аналитические пороги, learning_thresholds и simulation_limits; применяется к снимку при расчёте. |

Недатированное ожидаемое поступление хранится как активное событие с effective_date = null. Статус и остаток выводятся из его связей с частичными поступлениями. Полный экспорт включает новые справочники, распределения, настройки прогноза и взносы.

Контракт этапа 1 представлен в src/core/model.ts и src/core/portability.ts. Его Ledger и FinancialSnapshot используют один локальный профиль. Вложенная история в JSON является переносимым представлением transaction_history. Начисления и выделения восстанавливаются из проводок и резервов. Поля owner_id, гранты, таблицы пользователей, сеансы и журналы доставки относятся к облачной реализации. Проектные настройки forecast_history_days и percentile_policy имеют фиксированные значения в первой версии вычислений. Правила повторов экспортируются на этапе планирования, когда появляются как сохраняемые записи.
Тип счёта этапа 2 хранится как необязательный Account.kind (bank, cash, savings); старые JSON-снимки без поля продолжают открываться. Признак liquid хранится отдельно.
