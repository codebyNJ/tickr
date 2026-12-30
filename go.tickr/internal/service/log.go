package service

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/segmentio/kafka-go"

	"tickr/internal/config"
	"tickr/internal/model"
)

// openLog makes sure the topic exists and returns its first offset and the next free one.
func openLog(ctx context.Context) (low, high int64, err error) {
	client := &kafka.Client{Addr: kafka.TCP(config.KafkaBroker)}
	created, err := client.CreateTopics(ctx, &kafka.CreateTopicsRequest{
		Topics: []kafka.TopicConfig{{Topic: config.KafkaTopic, NumPartitions: 1, ReplicationFactor: 1}},
	})
	if err != nil {
		return 0, 0, err
	}
	if err := created.Errors[config.KafkaTopic]; err != nil && !errors.Is(err, kafka.TopicAlreadyExists) {
		return 0, 0, err
	}

	conn, err := kafka.DialLeader(ctx, "tcp", config.KafkaBroker, config.KafkaTopic, 0)
	if err != nil {
		return 0, 0, err
	}
	defer conn.Close()
	return conn.ReadOffsets()
}

func newWriter() *kafka.Writer {
	return &kafka.Writer{
		Addr:         kafka.TCP(config.KafkaBroker),
		Topic:        config.KafkaTopic,
		RequiredAcks: kafka.RequireAll,
		BatchSize:    1,
	}
}

// appendLog waits until Kafka has stored the message.
func appendLog(ctx context.Context, writer *kafka.Writer, message model.LogMessage) error {
	value, err := json.Marshal(message)
	if err != nil {
		return err
	}
	return writer.WriteMessages(ctx, kafka.Message{Key: []byte(config.Symbol), Value: value})
}

// newReader starts far enough back to include at least one saved state.
// It uses no consumer group, so every server gets every message.
func newReader(low, high int64) (*kafka.Reader, error) {
	reader := kafka.NewReader(kafka.ReaderConfig{
		Brokers:   []string{config.KafkaBroker},
		Topic:     config.KafkaTopic,
		Partition: 0,
		MaxWait:   100 * time.Millisecond,
	})
	return reader, reader.SetOffset(max(low, high-2*config.StepsBetweenStates))
}

func readLog(ctx context.Context, reader *kafka.Reader) (message model.LogMessage, offset int64, err error) {
	raw, err := reader.ReadMessage(ctx)
	if err != nil {
		return message, 0, err
	}
	return message, raw.Offset, json.Unmarshal(raw.Value, &message)
}
