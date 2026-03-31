const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const path = require('path');
const multer = require('multer');
const MessageModel = require('../schemas/messages');
const userModel = require('../schemas/users');
const { CheckLogin } = require('../utils/authHandler');

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/');
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const fileName = Date.now() + '-' + Math.round(Math.random() * 1_000_000_000) + ext;
    cb(null, fileName);
  }
});

const uploadAny = multer({
  storage: storage,
  limits: {
    fileSize: 20 * 1024 * 1024
  }
});

function parseMessageContent(req) {
  if (req.file) {
    return {
      type: 'file',
      text: req.file.path
    };
  }

  let payload = null;
  if (req.body.messageContent) {
    if (typeof req.body.messageContent === 'string') {
      try {
        payload = JSON.parse(req.body.messageContent);
      } catch (error) {
        payload = null;
      }
    } else {
      payload = req.body.messageContent;
    }
  }

  const type = (req.body.type || payload?.type || '').toString().trim();
  const text = (req.body.text || payload?.text || '').toString().trim();

  if (type === 'file') {
    throw new Error('Vui lòng gửi file kèm theo trường file');
  }

  if (!text) {
    throw new Error('Trường text là bắt buộc khi gửi tin nhắn văn bản');
  }

  return {
    type: 'text',
    text: text
  };
}

router.get('/:userId', CheckLogin, async function (req, res) {
  try {
    const currentUserId = req.user._id;
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).send({ message: 'userId không hợp lệ' });
    }

    const messages = await MessageModel.find({
      $or: [
        { from: currentUserId, to: userId },
        { from: userId, to: currentUserId }
      ]
    })
      .sort({ createdAt: 1 })
      .populate({ path: 'from', select: 'username fullName email' })
      .populate({ path: 'to', select: 'username fullName email' });

    res.send(messages);
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
});

router.post('/', CheckLogin, uploadAny.single('file'), async function (req, res) {
  try {
    const currentUserId = req.user._id;
    const to = req.body.to;

    if (!to) {
      return res.status(400).send({ message: 'Trường to là bắt buộc' });
    }
    if (!mongoose.Types.ObjectId.isValid(to)) {
      return res.status(400).send({ message: 'to không hợp lệ' });
    }
    if (to.toString() === currentUserId.toString()) {
      return res.status(400).send({ message: 'Không thể gửi tin nhắn cho chính bạn' });
    }

    const targetUser = await userModel.findOne({ _id: to, isDeleted: false });
    if (!targetUser) {
      return res.status(404).send({ message: 'Người nhận không tồn tại' });
    }

    const messageContent = parseMessageContent(req);

    const newMessage = new MessageModel({
      from: currentUserId,
      to: to,
      messageContent: messageContent
    });

    await newMessage.save();
    const populatedMessage = await MessageModel.findById(newMessage._id)
      .populate({ path: 'from', select: 'username fullName email' })
      .populate({ path: 'to', select: 'username fullName email' });

    res.send(populatedMessage);
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
});

router.get('/', CheckLogin, async function (req, res) {
  try {
    const currentUserId = mongoose.Types.ObjectId(req.user._id);

    const latestMessages = await MessageModel.aggregate([
      {
        $match: {
          $or: [{ from: currentUserId }, { to: currentUserId }]
        }
      },
      {
        $project: {
          from: 1,
          to: 1,
          messageContent: 1,
          createdAt: 1,
          contactUser: {
            $cond: [{ $eq: ['$from', currentUserId] }, '$to', '$from']
          }
        }
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$contactUser',
          message: { $first: '$$ROOT' }
        }
      },
      { $replaceRoot: { newRoot: '$message' } }
    ]);

    const populated = await MessageModel.populate(latestMessages, [
      { path: 'from', select: 'username fullName email' },
      { path: 'to', select: 'username fullName email' }
    ]);

    res.send(populated);
  } catch (error) {
    res.status(400).send({ message: error.message });
  }
});

module.exports = router;
