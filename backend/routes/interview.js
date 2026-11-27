const express = require('express');
const Interview = require('../models/Interview');
const QuestionBank = require('../models/QuestionBank');
const User = require('../models/User');
const { authMiddleware } = require('../middleware/auth');
const sentimentAnalyzer = require('../utils/sentimentAnalysis');
const { scoreAnswer } = require('../utils/answerScoring');
const { calculateOverallGradeFromScores } = require('../../shared/gradeUtils');

const router = express.Router();

// @route   GET /api/interviews
// @desc    Get user's interviews with pagination
// @access  Private
router.get('/', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const status = req.query.status;
    const type = req.query.type;

    // Build filter
    const filter = { user: userId };
    if (status) filter.status = status;
    if (type) filter.type = type;

    const skip = (page - 1) * limit;

    const interviews = await Interview.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Interview.countDocuments(filter);

    res.json({
      interviews,
      pagination: {
        current: page,
        pages: Math.ceil(total / limit),
        total,
        limit
      }
    });
  } catch (error) {
    console.error('Get interviews error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to fetch interviews'
    });
  }
});

// @route   POST /api/interviews
// @desc    Create a new interview
// @access  Private
router.post('/', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const { title, type, difficulty, questionCount = 5 } = req.body;

    // Validation
    if (!title || !type || !difficulty) {
      return res.status(400).json({
        error: 'Validation error',
        message: 'Title, type, and difficulty are required'
      });
    }

    // Get random questions from question bank with expected answers
    const questions = await QuestionBank.aggregate([
      { 
        $match: { 
          category: type, 
          difficulty: difficulty,
          isActive: true 
        } 
      },
      { $sample: { size: Math.min(questionCount, 20) } } // Max 20 questions
    ]);

    if (questions.length === 0) {
      return res.status(404).json({
        error: 'No questions found',
        message: `No questions available for ${type} interviews at ${difficulty} level`
      });
    }

    // Format questions for interview with expected answers
    const formattedQuestions = questions.map((q, index) => ({
      id: `q${index + 1}`,
      text: q.question,
      category: q.subcategory,
      expectedTime: q.timeLimit || 120,
      expectedAnswer: q.expectedAnswer || '', // Include expected answer
      questionData: { // Store full question data for scoring
        category: q.category,
        subcategory: q.subcategory,
        difficulty: q.difficulty,
        expectedAnswer: q.expectedAnswer || '',
        expectedAnswerStructure: q.expectedAnswerStructure || '',
        sampleAnswerPoints: q.sampleAnswerPoints || []
      }
    }));

    // Create interview
    const interview = new Interview({
      user: userId,
      title,
      type,
      difficulty,
      questions: formattedQuestions,
      status: 'draft'
    });

    await interview.save();

    res.status(201).json({
      message: 'Interview created successfully',
      interview: {
        id: interview._id,
        title: interview.title,
        type: interview.type,
        difficulty: interview.difficulty,
        status: interview.status,
        questionCount: interview.questions.length,
        createdAt: interview.createdAt
      }
    });
  } catch (error) {
    console.error('Create interview error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to create interview'
    });
  }
});

// @route   GET /api/interviews/:id
// @desc    Get specific interview details
// @access  Private
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const interviewId = req.params.id;

    const interview = await Interview.findOne({
      _id: interviewId,
      user: userId
    });

    if (!interview) {
      return res.status(404).json({
        error: 'Interview not found',
        message: 'Interview not found or access denied'
      });
    }

    res.json({ interview });
  } catch (error) {
    console.error('Get interview error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to fetch interview'
    });
  }
});

// @route   PUT /api/interviews/:id/start
// @desc    Start an interview
// @access  Private
router.put('/:id/start', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const interviewId = req.params.id;

    const interview = await Interview.findOne({
      _id: interviewId,
      user: userId
    });

    if (!interview) {
      return res.status(404).json({
        error: 'Interview not found',
        message: 'Interview not found or access denied'
      });
    }

    if (interview.status !== 'draft' && interview.status !== 'paused') {
      return res.status(400).json({
        error: 'Invalid status',
        message: 'Interview can only be started from draft or paused status'
      });
    }

    interview.status = 'in-progress';
    if (!interview.startedAt) {
      interview.startedAt = new Date();
    }

    await interview.save();

    res.json({
      message: 'Interview started successfully',
      interview: {
        id: interview._id,
        status: interview.status,
        startedAt: interview.startedAt,
        questions: interview.questions.map(q => ({
          id: q.id,
          text: q.text,
          category: q.category,
          expectedTime: q.expectedTime
        }))
      }
    });
  } catch (error) {
    console.error('Start interview error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to start interview'
    });
  }
});

// @route   PUT /api/interviews/:id/questions/:questionId/response
// @desc    Submit text response for a question
// @access  Private
router.put('/:id/questions/:questionId/response', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const { id: interviewId, questionId } = req.params;
    const { text, duration } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({
        error: 'Validation error',
        message: 'Text response is required'
      });
    }

    const interview = await Interview.findOne({
      _id: interviewId,
      user: userId
    });

    if (!interview) {
      return res.status(404).json({
        error: 'Interview not found',
        message: 'Interview not found or access denied'
      });
    }

    if (interview.status !== 'in-progress') {
      return res.status(400).json({
        error: 'Invalid status',
        message: 'Interview must be in progress to submit responses'
      });
    }

    // Find the question
    const questionIndex = interview.questions.findIndex(q => q.id === questionId);

    if (questionIndex === -1) {
      return res.status(404).json({
        error: 'Question not found',
        message: 'Question not found in this interview'
      });
    }

    // Perform text analysis
    const questionType = interview.type;
    const analysis = sentimentAnalyzer.analyzeText(text, questionType);

    // Update question with response and analysis
    const responseData = {
      text: text.trim(),
      duration: duration || 0,
      submittedAt: new Date()
    };

    interview.questions[questionIndex].response = responseData;
    interview.questions[questionIndex].analysis = analysis;

    // Add strengths based on analysis
    const strengths = [];

    // Score the answer against expected answer if available
    const questionData = interview.questions[questionIndex];

    if (questionData && questionData.expectedAnswer && responseData.text) {
      const scoringResult = scoreAnswer(responseData.text, questionData.expectedAnswer);

      interview.questions[questionIndex].analysis.answerScore = {
        score: scoringResult.score,
        grade: scoringResult.grade || 'C',
        feedback: scoringResult.feedback
      };

      if (scoringResult.score >= 7) {
        strengths.push('Strong answer content');
      }

      if (scoringResult.grade && ['A+', 'A', 'A-', 'B+'].includes(scoringResult.grade)) {
        strengths.push('Excellent answer quality');
      }
    }
    if (analysis.confidence.score >= 7) strengths.push('Confident tone');
    if (analysis.communication.clarity >= 7) strengths.push('Clear communication');
    if (analysis.sentiment && analysis.sentiment.positivity > 0.6) strengths.push('Positive attitude');
    if (analysis.communication.wordCount > 50) strengths.push('Detailed response');

    interview.questions[questionIndex].analysis.strengths = strengths;

    await interview.save();

    res.json({
      message: 'Response submitted and analyzed successfully',
      analysis: interview.questions[questionIndex].analysis,
      question: {
        id: questionId,
        text: responseData.text,
        duration: responseData.duration,
        hasResponse: true,
        submittedAt: responseData.submittedAt
      }
    });
  } catch (error) {
    console.error('Submit response error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to submit response'
    });
  }
});

// @route   PUT /api/interviews/:id/complete
// @desc    Complete an interview
// @access  Private
router.put('/:id/complete', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const interviewId = req.params.id;

    console.log('=== INTERVIEW COMPLETION REQUEST ===');
    console.log('User ID:', userId);
    console.log('Interview ID:', interviewId);

    const interview = await Interview.findOne({
      _id: interviewId,
      user: userId
    });

    if (!interview) {
      console.log('ERROR: Interview not found');
      return res.status(404).json({
        error: 'Interview not found',
        message: 'Interview not found or access denied'
      });
    }

    console.log('Current interview status:', interview.status);
    console.log('Interview questions count:', interview.questions.length);
    console.log('Questions with responses:', interview.questions.filter(q => q.response).length);

    // Allow completion from 'draft', 'in-progress' and 'completed' status
    // This handles edge cases where the interview might be stuck in draft
    if (interview.status !== 'in-progress' && interview.status !== 'completed' && interview.status !== 'draft') {
      console.log('ERROR: Invalid status for completion:', interview.status);
      return res.status(400).json({
        error: 'Invalid status',
        message: `Interview cannot be completed from status: ${interview.status}. Valid statuses: draft, in-progress, completed`
      });
    }

    // If already completed, just return the existing data
    if (interview.status === 'completed') {
      console.log('Interview already completed, returning existing data');
      return res.json({
        message: 'Interview already completed',
        interview: {
          id: interview._id,
          status: interview.status,
          completedAt: interview.completedAt,
          duration: interview.duration,
          overallAnalysis: interview.overallAnalysis,
          feedback: interview.feedback
        }
      });
    }

    console.log('Proceeding with interview completion...');
    
    // Ensure the interview is marked as started if it wasn't already
    if (!interview.startedAt) {
      console.log('Interview was never started, setting start time to now');
      interview.startedAt = new Date();
    }
    
    // Mark as completed
    interview.status = 'completed';
    interview.completedAt = new Date();
    
    if (interview.startedAt) {
      interview.duration = Math.floor((interview.completedAt - interview.startedAt) / 1000);
    }

    // Generate AI feedback
    const answeredQuestions = interview.questions.filter(q => q.response && q.response.text);
    
    console.log(`Interview completion: ${answeredQuestions.length} answered questions out of ${interview.questions.length} total`);
    
    if (answeredQuestions.length > 0) {
      const avgConfidence = answeredQuestions.reduce((sum, q) => 
        sum + (q.analysis?.confidence?.score || 0), 0) / answeredQuestions.length;
      
      const avgClarity = answeredQuestions.reduce((sum, q) => 
        sum + (q.analysis?.communication?.clarity || 0), 0) / answeredQuestions.length;
        
      // Calculate average answer score if available
      const questionsWithScores = answeredQuestions.filter(q => q.analysis?.answerScore?.score !== undefined);
      const avgAnswerScore = questionsWithScores.length > 0
        ? questionsWithScores.reduce((sum, q) => sum + q.analysis.answerScore.score, 0) / questionsWithScores.length
        : null;
        
      // Calculate overall grade based on answer scores using shared utility
      let overallGrade = 'C';
      if (questionsWithScores.length > 0) {
        overallGrade = calculateOverallGradeFromScores(questionsWithScores.map(q => q.analysis.answerScore));
        
        // If average score is very high, ensure grade is at least A-
        if (avgAnswerScore >= 9) {
          // Only upgrade if the current grade is lower than A-
          const gradeOrder = ["F", "D", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
          const currentGradeIndex = gradeOrder.indexOf(overallGrade);
          const aMinusIndex = gradeOrder.indexOf("A-");
          if (currentGradeIndex < aMinusIndex) {
            overallGrade = 'A-';
          }
        }
      }
      
      // Calculate total word count properly from all responses
      const totalWordCount = answeredQuestions.reduce((sum, q) => {
        let wordCount = 0;
        
        if (q.analysis?.communication?.wordCount) {
          wordCount = q.analysis.communication.wordCount;
        } else if (q.response?.text) {
          wordCount = q.response.text.trim().split(/\s+/).filter(word => word.length > 0).length;
        }
        
        return sum + wordCount;
      }, 0);

      const totalFillerWords = answeredQuestions.reduce((sum, q) => 
        sum + (q.analysis?.communication?.fillerWords || 0), 0);
        
      // Generate overall analysis
      interview.overallAnalysis = {
        averageConfidence: parseFloat(avgConfidence.toFixed(1)),
        averageClarity: parseFloat(avgClarity.toFixed(1)),
        answerScore: avgAnswerScore !== null ? parseFloat(avgAnswerScore.toFixed(1)) : 0,
        answeredQuestions: answeredQuestions.length,
        totalQuestions: interview.questions.length,
        communicationScore: 0, // Will be calculated by pre-save hook
        sentimentScore: 0, // Will be calculated by pre-save hook
        overallScore: 0, // Will be calculated by pre-save hook
        strengths: [], // Will be calculated by pre-save hook
        improvements: [], // Will be calculated by pre-save hook
        grade: overallGrade,
        breakdown: {
          textAnalysis: 0, // Will be calculated by pre-save hook
          overallPerformance: 0 // Will be calculated by pre-save hook
        }
      };

      // Generate enhanced feedback summary
      let summary = `You completed ${answeredQuestions.length} questions with an average confidence score of ${avgConfidence.toFixed(1)}/10 and clarity score of ${avgClarity.toFixed(1)}/10.`;
      
      // Include answer quality score if available
      if (avgAnswerScore !== null) {
        summary += ` Your answer content received an average score of ${avgAnswerScore.toFixed(1)}/10 (Grade: ${overallGrade}) based on expected answers.`;
      }
      
      if (totalWordCount > 0) {
        summary += ` You provided a total of ${totalWordCount} words across all responses.`;
      }
      
      const recommendations = [];
      const nextSteps = [];

      if (avgConfidence < 7) {
        recommendations.push('Practice using more assertive, confident language about your achievements');
        nextSteps.push('Review and refine your phrasing to highlight measurable outcomes');
      }

      if (avgClarity < 7) {
        recommendations.push('Work on structuring your answers more clearly using the STAR method');
        nextSteps.push('Practice organizing your thoughts into clear paragraphs before submitting');
      }

      // Add recommendations based on answer content score
      if (avgAnswerScore !== null && avgAnswerScore < 7) {
        recommendations.push('Focus on addressing key points expected in your answers');
        nextSteps.push('Review common questions and prepare comprehensive answers');
      }

      if (totalFillerWords > answeredQuestions.length * 3) {
        recommendations.push('Reduce filler words to make your written responses sharper and more concise');
        nextSteps.push('Proofread your answers to trim unnecessary hedging words');
      }
      
      if (totalWordCount > 0 && totalWordCount / answeredQuestions.length < 30) {
        recommendations.push('Try to provide more detailed responses with specific examples');
        nextSteps.push('Practice elaborating on your experiences with concrete details');
      }

      if (avgConfidence >= 8 && avgClarity >= 8) {
        recommendations.push('Excellent communication skills! Continue practicing to maintain this level');
        nextSteps.push('Consider practicing more challenging interview scenarios');
      }

      let comprehensiveFeedback;
      try {
        comprehensiveFeedback = sentimentAnalyzer.generateComprehensiveFeedback(
          { confidence: { score: avgConfidence }, communication: { clarity: avgClarity } }
        );
      } catch (feedbackError) {
        console.warn('Comprehensive feedback generation failed:', feedbackError.message);
        comprehensiveFeedback = {
          summary: `Interview completed with ${answeredQuestions.length} questions answered.`,
          strengths: ['Completed the interview'],
          improvements: ['Continue practicing'],
          scores: {
            confidence: avgConfidence,
            clarity: avgClarity
          }
        };
      }

      interview.feedback = {
        ai: {
          summary,
          recommendations,
          nextSteps,
          comprehensiveAnalysis: comprehensiveFeedback
        }
      };
    }

    await interview.save();

    // Update user stats
    try {
      await User.findByIdAndUpdate(userId, {
        $inc: { 'stats.totalInterviews': 1 },
        $set: {
          'stats.averageConfidence': await calculateUserAverageConfidence(userId),
          'stats.averageClarity': await calculateUserAverageClarity(userId)
        }
      });
      console.log('User stats updated successfully');
    } catch (statsError) {
      console.warn('Failed to update user stats:', statsError.message);
      // Don't fail the interview completion if stats update fails
    }

    console.log('Interview completed successfully:', {
      id: interview._id,
      status: interview.status,
      duration: interview.duration,
      answeredQuestions: answeredQuestions.length
    });

    res.json({
      message: 'Interview completed successfully',
      interview: {
        id: interview._id,
        status: interview.status,
        completedAt: interview.completedAt,
        duration: interview.duration,
        overallAnalysis: interview.overallAnalysis,
        feedback: interview.feedback
      }
    });
  } catch (error) {
    console.error('Complete interview error:', error);
    console.error('Error stack:', error.stack);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to complete interview',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Helper function to calculate user average confidence
async function calculateUserAverageConfidence(userId) {
  const interviews = await Interview.find({
    user: userId,
    status: 'completed'
  });

  if (interviews.length === 0) return 0;

  const totalConfidence = interviews.reduce((sum, interview) => {
    return sum + (interview.overallAnalysis?.averageConfidence || 0);
  }, 0);

  return totalConfidence / interviews.length;
}

// Helper function to calculate user average clarity
async function calculateUserAverageClarity(userId) {
  const interviews = await Interview.find({
    user: userId,
    status: 'completed'
  });

  if (interviews.length === 0) return 0;

  const totalClarity = interviews.reduce((sum, interview) => {
    return sum + (interview.overallAnalysis?.averageClarity || 0);
  }, 0);

  return totalClarity / interviews.length;
}

// @route   DELETE /api/interviews/:id
// @desc    Delete an interview
// @access  Private
router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    const userId = req.user._id;
    const interviewId = req.params.id;

    const interview = await Interview.findOneAndDelete({
      _id: interviewId,
      user: userId
    });

    if (!interview) {
      return res.status(404).json({
        error: 'Interview not found',
        message: 'Interview not found or access denied'
      });
    }

    res.json({
      message: 'Interview deleted successfully'
    });
  } catch (error) {
    console.error('Delete interview error:', error);
    res.status(500).json({
      error: 'Server error',
      message: 'Failed to delete interview'
    });
  }
});

module.exports = router;